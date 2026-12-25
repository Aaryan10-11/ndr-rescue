"""
One shared password for the pilot desk. The login cookie is signed, so nothing is stored on the server.
People also type their name, so the audit trail can show who did what. The name is not checked.
Guests enter with one click and no password. They never see phone numbers or addresses (see guest.py).
"""

import base64
import hashlib
import hmac
from dataclasses import dataclass
from urllib.parse import quote, unquote

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field

from app.tms.clock import Clock

COOKIE = "ndr_console"
LOGIN_SECONDS = 12 * 3600
MAX_FAILURES, FAILURE_WINDOW_SECONDS = 10, 600
# Stands for the name in a guest's cookie. Typed names are quoted, so nobody can type it.
GUEST_MARK = "*"


@dataclass
class Visitor:
    name: str
    guest: bool = False


class LoginBody(BaseModel):
    password: str = Field(max_length=200)
    name: str = Field("Desk", min_length=1, max_length=40)


class Auth:
    def __init__(self, password: str, secret: str, clock: Clock, guest_access: bool):
        self._password = password
        self._secret = secret
        self._clock = clock
        self._guest_access = guest_access
        self._failures: list[float] = []

    async def require_login(self, request: Request) -> Visitor:
        """Returns who is asking. The cookie is "<expiry in milliseconds>:<name>.<signature>"."""
        content, _, signature = request.cookies.get(COOKIE, "").rpartition(".")
        expires, _, name = content.partition(":")
        if not _same(signature, self._sign(content)) or int(expires) <= self._now() * 1000:
            raise HTTPException(401, "Please log in")
        if name == GUEST_MARK:
            if not self._guest_access:
                raise HTTPException(401, "Please log in")
            return Visitor("Guest", guest=True)
        return Visitor(unquote(name) or "Desk")  # Cookies from before we asked for a name have none.

    def routes(self) -> APIRouter:
        router = APIRouter()

        @router.get("/api/login")
        async def ways_in():
            return {"guest": self._guest_access}

        @router.post("/api/login/guest")
        async def guest_login(request: Request, response: Response):
            if not self._guest_access:
                raise HTTPException(404, "Guest access is turned off")
            self._set_cookie(request, response, GUEST_MARK)
            return {"ok": True}

        @router.post("/api/login")
        async def login(body: LoginBody, request: Request, response: Response):
            self._failures = [at for at in self._failures if at > self._now() - FAILURE_WINDOW_SECONDS]
            if len(self._failures) >= MAX_FAILURES:
                raise HTTPException(429, "Too many wrong passwords. Try again in 10 minutes.")
            if not _same(body.password, self._password):
                self._failures.append(self._now())
                raise HTTPException(401, "Wrong password")
            self._set_cookie(request, response, quote(body.name.strip() or "Desk", safe=""))
            return {"ok": True}

        @router.post("/api/logout")
        async def logout(response: Response):
            response.delete_cookie(COOKIE, httponly=True, samesite="strict")
            return {"ok": True}

        return router

    def _set_cookie(self, request: Request, response: Response, name: str) -> None:
        content = f"{round((self._now() + LOGIN_SECONDS) * 1000)}:{name}"
        response.set_cookie(
            COOKIE,
            f"{content}.{self._sign(content)}",
            max_age=LOGIN_SECONDS,
            httponly=True,
            samesite="strict",
            secure=request.headers.get("x-forwarded-proto") == "https",
        )

    def _now(self) -> float:
        return self._clock.now().timestamp()

    def _sign(self, text: str) -> str:
        key = f"{self._secret}:{self._password}".encode()
        signature = hmac.new(key, text.encode(), hashlib.sha256).digest()
        return base64.urlsafe_b64encode(signature).decode().rstrip("=")


def _same(a: str, b: str) -> bool:
    """Takes equally long for every wrong value, so the time gives nothing away."""
    return hmac.compare_digest(a.encode(), b.encode())
