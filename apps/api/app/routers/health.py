"""Health check endpoint."""

from fastapi import APIRouter
from pydantic import BaseModel

from app.config import get_settings
from app.db import check_db_health

router = APIRouter(tags=["health"])


class HealthResponse(BaseModel):
    """Health status payload returned by /api/v1/healthz."""

    status: str
    db: str
    asr_mode: str


@router.get("/healthz", response_model=HealthResponse)
def healthz() -> HealthResponse:
    """Check API process, database reachability, and active ASR mode."""
    settings = get_settings()
    db_ok = check_db_health()
    return HealthResponse(
        status="ok" if db_ok else "degraded",
        db="ok" if db_ok else "unreachable",
        asr_mode=settings.asr_mode,
    )
