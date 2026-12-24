"""What every request goes through: security headers, a size limit, a log line and safe error messages."""

import time

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.datastructures import MutableHeaders
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.log import Log, log_failure

MAX_BODY_BYTES = 64 * 1024
HEADERS = {
    "referrer-policy": "no-referrer",  # The chat link is a secret, so it must not leak to other sites.
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
}


class SafetyMiddleware:
    def __init__(self, app, log: Log):
        self._app = app
        self._log = log

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self._app(scope, receive, send)
        started = time.monotonic()
        status = None
        size = 0

        async def limited_receive():
            nonlocal size
            message = await receive()
            size += len(message.get("body", b""))
            if size > MAX_BODY_BYTES:
                raise HTTPException(413, "The request is too large")
            return message

        async def send_with_headers(message):
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
                MutableHeaders(scope=message).update(HEADERS)
            await send(message)

        def route() -> str:
            # The pattern, such as /api/chat/{conversation_id}. The real path contains secrets.
            return getattr(scope.get("route"), "path", "unknown")

        try:
            await self._app(scope, limited_receive, send_with_headers)
        except Exception as error:
            log_failure(self._log, error, route=route())
            if status is None:
                response = JSONResponse({"error": "Something went wrong"}, 500)
                await response(scope, receive, send_with_headers)
        ms = round((time.monotonic() - started) * 1000)
        self._log({"method": scope["method"], "route": route(), "status": status, "ms": ms})


def add_safety(app: FastAPI, log: Log) -> None:
    app.add_middleware(SafetyMiddleware, log=log)

    @app.exception_handler(StarletteHTTPException)
    async def our_message(request: Request, error: StarletteHTTPException):
        return JSONResponse({"error": error.detail}, error.status_code)

    @app.exception_handler(RequestValidationError)
    async def wrong_input(request: Request, error: RequestValidationError):
        return JSONResponse({"error": "Invalid request"}, 400)
