"""SwasthSetu FastAPI entrypoint."""

import logging
import uuid
from collections.abc import Awaitable, Callable

from fastapi import FastAPI, Request, Response

from app.config import get_settings
from app.errors import configure_logging, log_event, register_exception_handlers
from app.routers import admin, auth, care, core_access, doctor, health, sync

settings = get_settings()
configure_logging(settings.log_level)
logger = logging.getLogger("swasthsetu.api")


def create_app() -> FastAPI:
    """Create and configure the FastAPI application instance."""
    application = FastAPI(
        title="SwasthSetu API",
        version="0.1.0",
        description="Offline-first rural care-completion prototype API (synthetic data only).",
    )
    register_exception_handlers(application)

    @application.middleware("http")
    async def attach_request_id(
        request: Request,
        call_next: Callable[[Request], Awaitable[Response]],
    ) -> Response:
        request_id = request.headers.get("X-Request-Id", str(uuid.uuid4()))
        request.state.request_id = request_id
        response = await call_next(request)
        response.headers["X-Request-Id"] = request_id
        log_event(
            logger,
            "http_request",
            request_id=request_id,
            method=request.method,
            path=request.url.path,
            status_code=response.status_code,
        )
        return response

    application.include_router(health.router, prefix="/api/v1")
    application.include_router(auth.router, prefix="/api/v1")
    application.include_router(core_access.router, prefix="/api/v1")
    application.include_router(doctor.router, prefix="/api/v1")
    application.include_router(care.router, prefix="/api/v1")
    application.include_router(sync.router, prefix="/api/v1")
    application.include_router(admin.router, prefix="/api/v1")
    return application


app = create_app()
