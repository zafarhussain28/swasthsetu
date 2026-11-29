"""Standard API error envelope, domain exception type, and PHI-safe logging."""

import json
import logging
import uuid
from typing import Any

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse


class AppError(Exception):
    """Typed application error mapped to the standard API error envelope."""

    def __init__(
        self,
        code: str,
        message_key: str,
        status_code: int = 400,
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(code)
        self.code = code
        self.message_key = message_key
        self.status_code = status_code
        self.details = details


def configure_logging(level: str = "INFO") -> None:
    """Configure structured JSON logging with no PHI fields."""
    logging.basicConfig(level=getattr(logging, level.upper(), logging.INFO), format="%(message)s")


def log_event(logger: logging.Logger, event: str, request_id: str, **fields: Any) -> None:
    """Emit a structured JSON log line; callers must never pass PHI."""
    payload = {"event": event, "request_id": request_id, **fields}
    logger.info(json.dumps(payload, default=str))


def register_exception_handlers(app: FastAPI) -> None:
    """Register global handlers producing the standard error envelope."""

    @app.exception_handler(AppError)
    async def handle_app_error(request: Request, exc: AppError) -> JSONResponse:
        request_id = getattr(request.state, "request_id", str(uuid.uuid4()))
        body: dict[str, Any] = {
            "error": {
                "code": exc.code,
                "message_key": exc.message_key,
                "request_id": request_id,
            }
        }
        if exc.details is not None:
            body["error"]["details"] = exc.details
        return JSONResponse(status_code=exc.status_code, content=body)
