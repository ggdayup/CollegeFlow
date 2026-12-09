"""
@intent: FastAPI catalog crawler microservice exposing crawl trigger and task status endpoints for university curriculum extraction.
@rejected: Never run Scrapy/Twisted inside FastAPI or Celery worker threads; isolate crawls via subprocess `scrapy runspider`.
@hard-gate: Local `BackgroundTasks` + JSON status files are first-class; Celery/Redis must remain optional.
@hard-gate: All endpoints require `X-Internal-Secret` matching `INTERNAL_FASTAPI_SECRET` (fail-closed outside `ENV=development`), strict UUID `task_id` path containment, SSRF URL validation, explicit CORS allowlist, and sanitized error responses.
"""
from contextlib import asynccontextmanager
import hmac
import json
import logging
import os
import re
import uuid
from typing import Optional

from fastapi import BackgroundTasks, Depends, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from backend.tasks import (
    crawl_and_parse_curriculum_task,
    run_pipeline,
    update_local_task_status,
    validate_crawl_url_core,
)

logger = logging.getLogger(__name__)

DEFAULT_ALLOWED_ORIGINS = ["http://localhost:38090", "http://127.0.0.1:38090"]
_SAFE_ASSOCIATION_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,128}$")


def _get_runtime_env() -> str:
    return os.environ.get("ENV", os.environ.get("NODE_ENV", "production")).strip().lower()


def _get_allowed_origins() -> list[str]:
    raw = os.environ.get("ALLOWED_ORIGINS", "")
    if not raw.strip():
        return list(DEFAULT_ALLOWED_ORIGINS)
    origins = [
        origin.strip()
        for origin in raw.split(",")
        if origin.strip() and origin.strip() != "*"
    ]
    return origins or list(DEFAULT_ALLOWED_ORIGINS)


def verify_internal_secret(
    x_internal_secret: Optional[str] = Header(default=None, alias="X-Internal-Secret"),
) -> None:
    """Enforce X-Internal-Secret header using constant-time comparison (fail-closed)."""
    expected = os.environ.get("INTERNAL_FASTAPI_SECRET", "").strip()
    if not expected:
        if _get_runtime_env() == "development":
            logger.warning(
                "INTERNAL_FASTAPI_SECRET is not set; allowing request only because ENV=development."
            )
            return
        logger.error("INTERNAL_FASTAPI_SECRET is not configured; rejecting request (fail-closed).")
        raise HTTPException(status_code=401, detail="Unauthorized.")

    if not x_internal_secret:
        raise HTTPException(status_code=401, detail="Unauthorized.")

    if not hmac.compare_digest(
        x_internal_secret.encode("utf-8"),
        expected.encode("utf-8"),
    ):
        raise HTTPException(status_code=403, detail="Forbidden.")


def validate_crawl_url(url: str) -> str:
    """Validate crawl URL against SSRF and raise HTTP 400 on rejection."""
    try:
        return validate_crawl_url_core(url)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@asynccontextmanager
async def lifespan(_app: FastAPI):
    expected = os.environ.get("INTERNAL_FASTAPI_SECRET", "").strip()
    if not expected:
        if _get_runtime_env() == "development":
            logger.warning(
                "INTERNAL_FASTAPI_SECRET is not set; starting FastAPI in development fallback mode."
            )
        else:
            raise RuntimeError(
                "INTERNAL_FASTAPI_SECRET must be configured when ENV is not 'development'."
            )
    yield


_is_dev = _get_runtime_env() == "development"
app = FastAPI(
    title="College Major Catalog Crawler API",
    description="Microservice to scrape university catalogs, prune DOM content, and extract structured curricula via Gemini.",
    version="1.0.0",
    lifespan=lifespan,
    docs_url="/docs" if _is_dev else None,
    redoc_url="/redoc" if _is_dev else None,
    openapi_url="/openapi.json" if _is_dev else None,
    dependencies=[Depends(verify_internal_secret)],
)

# Restrict CORS to explicit allowlist (BFF origin by default)
app.add_middleware(
    CORSMiddleware,
    allow_origins=_get_allowed_origins(),
    allow_credentials=True,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "X-Internal-Secret", "Accept-Language"],
)


class CrawlRequest(BaseModel):
    url: str
    association_id: str


class CrawlResponse(BaseModel):
    task_id: str
    state: str
    message: str


class TaskStatusResponse(BaseModel):
    task_id: str
    state: str
    progress: int
    message: str
    result: Optional[dict] = None


@app.post("/curriculum/crawl", response_model=CrawlResponse, status_code=202)
def trigger_curriculum_crawl(request: CrawlRequest, background_tasks: BackgroundTasks):
    """
    Triggers catalog spider in background for the given registrar URL.
    Attempts Celery queue submission first, with standard local BackgroundTasks fallback.
    """
    validated_url = validate_crawl_url(request.url)
    if not _SAFE_ASSOCIATION_ID_RE.fullmatch(request.association_id):
        raise HTTPException(status_code=400, detail="Invalid association_id format.")

    task_id = str(uuid.uuid4())

    # 1. Update initial local task state
    update_local_task_status(
        task_id=task_id,
        state="CONNECTED",
        progress=10,
        message="Queuing catalog parsing pipeline..."
    )

    # 2. Run crawl pipeline in self-contained FastAPI background thread
    background_tasks.add_task(run_pipeline, task_id, validated_url, request.association_id)
    message = "Crawl pipeline successfully initiated in background thread."

    # 3. Optional Celery queue trigger (if Redis broker is connected)
    try:
        crawl_and_parse_curriculum_task.apply_async(
            args=[validated_url, request.association_id],
            task_id=f"celery-{task_id}"
        )
    except Exception:
        logger.debug("Optional Celery dispatch unavailable for task_id=%s", task_id)

    return CrawlResponse(
        task_id=task_id,
        state="CONNECTED",
        message=message
    )


@app.get("/curriculum/status/{task_id}", response_model=TaskStatusResponse)
def get_task_status(task_id: str):
    """
    Polls the current execution status and parsing results of a crawling task.
    """
    try:
        canonical_id = str(uuid.UUID(task_id))
    except (ValueError, AttributeError, TypeError):
        raise HTTPException(status_code=400, detail="Invalid task_id format.")

    tasks_dir = os.path.realpath(
        os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "tasks")
    )
    status_file = os.path.realpath(os.path.join(tasks_dir, f"{canonical_id}.json"))
    if os.path.commonpath([tasks_dir, status_file]) != tasks_dir or status_file == tasks_dir:
        raise HTTPException(status_code=400, detail="Invalid task_id path.")

    # If the local state file exists, read it directly (highly reliable)
    if os.path.exists(status_file):
        try:
            with open(status_file, "r") as f:
                task_data = json.load(f)
            return TaskStatusResponse(
                task_id=canonical_id,
                state=task_data.get("state", "UNKNOWN"),
                progress=task_data.get("progress", 0),
                message=task_data.get("message", ""),
                result=task_data.get("result")
            )
        except Exception:
            logger.exception("Failed to read task status payload for task_id=%s", canonical_id)
            raise HTTPException(status_code=500, detail="Failed to read task status payload.")

    # Try querying Celery directly if state file is not ready yet
    try:
        from celery.result import AsyncResult
        res = AsyncResult(canonical_id)
        if res.state == "SUCCESS":
            result_payload = res.result
            return TaskStatusResponse(
                task_id=canonical_id,
                state="COMPLETED",
                progress=100,
                message="Celery task successfully completed.",
                result=result_payload.get("curriculum") if isinstance(result_payload, dict) else None
            )
        elif res.state == "FAILURE":
            logger.error("Celery task %s failed: %s", canonical_id, res.info)
            return TaskStatusResponse(
                task_id=canonical_id,
                state="FAILED",
                progress=100,
                message="Crawl task failed."
            )
        elif res.state in ["PENDING", "STARTED"]:
            return TaskStatusResponse(
                task_id=canonical_id,
                state="CONNECTED",
                progress=20,
                message="Celery task is pending in queue or started."
            )
    except Exception:
        logger.debug("Optional Celery status lookup unavailable for task_id=%s", canonical_id)

    raise HTTPException(status_code=404, detail="Task ID not found.")
