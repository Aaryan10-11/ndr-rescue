"""One shared password for the pilot desk. The login cookie is signed, so nothing is stored on the server."""

import base64
import hashlib
import hmac

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field

from app.tms.clock import Clock

COOKIE = "ndr_console"
LOGIN_SECONDS = 12 * 3600
MAX_FAILURES, FAILURE_WINDOW_SECONDS = 10, 600


class LoginBody(BaseModel):
    password: str = Field(max_length=200)


class Auth:
    def __init__(self, password: str, secret: str, clock: Clock):
        self._password = password
        self._secret = secret
        self._clock = clock
        self._failures: list[float] = []

    async def require_login(self, request: Request) -> None:
        """The cookie is "<expiry in milliseconds>.<signature>"."""
        expires, _, signature = request.cookies.get(COOKIE, "").partition(".")
        if not _same(signature, self._sign(expires)) or int(expires) <= self._now() * 1000:
            raise HTTPException(401, "Please log in")

    def routes(self) -> APIRouter:
        router = APIRouter()

        @router.post("/api/login")
        async def login(body: LoginBody, request: Request, response: Response):
            self._failures = [at for at in self._failures if at > self._now() - FAILURE_WINDOW_SECONDS]
            if len(self._failures) >= MAX_FAILURES:
                raise HTTPException(429, "Too many wrong passwords. Try again in 10 minutes.")
            if not _same(body.password, self._password):
                self._failures.append(self._now())
                raise HTTPException(401, "Wrong password")
            expires = str(round((self._now() + LOGIN_SECONDS) * 1000))
            response.set_cookie(
                COOKIE,
                f"{expires}.{self._sign(expires)}",
                max_age=LOGIN_SECONDS,
                httponly=True,
                samesite="strict",
                secure=request.headers.get("x-forwarded-proto") == "https",
            )
            return {"ok": True}

        @router.post("/api/logout")
        async def logout(response: Response):
            response.delete_cookie(COOKIE, httponly=True, samesite="strict")
            return {"ok": True}

        return router

    def _now(self) -> float:
        return self._clock.now().timestamp()

    def _sign(self, text: str) -> str:
        key = f"{self._secret}:{self._password}".encode()
        signature = hmac.new(key, text.encode(), hashlib.sha256).digest()
        return base64.urlsafe_b64encode(signature).decode().rstrip("=")


def _same(a: str, b: str) -> bool:
    """Takes equally long for every wrong value, so the time gives nothing away."""
    return hmac.compare_digest(a.encode(), b.encode())
