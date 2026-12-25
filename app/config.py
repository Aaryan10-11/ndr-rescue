import math
from collections.abc import Mapping
from dataclasses import dataclass


@dataclass(frozen=True)
class Config:
    port: int
    database_url: str
    tms_base_url: str
    tms_api_key: str
    # Without a Claude key the agent still works, using rules only.
    anthropic_api_key: str | None
    # Encrypts the TMS keys testers send, so they survive a restart.
    app_secret: str
    console_password: str
    # Lets anyone open the console with one click. Phone numbers and addresses stay hidden for them.
    guest_access: bool
    webhook_token: str | None
    # Vercel stops the app between requests, so timers do not work there.
    on_vercel: bool
    # Lets an outside scheduler run the background jobs. Needed on Vercel only.
    jobs_token: str | None
    eval_hooks: bool
    # What STOP covers: "phone" or "shipment". All sandbox NDRs share one phone number, so the sandbox needs "shipment".
    opt_out_by: str
    poll_minutes: float
    outreach_max_age_hours: float
    # New chats per hour. Lets the pilot start small; 0 turns outreach off.
    outreach_per_hour: float
    reminder_minutes: float
    desk_minutes: float
    usd_to_inr: float
    # Meta's India rate since 1 Oct 2026, before tax. Templates and normal replies cost the same.
    whatsapp_inr_per_message: float


def read_config(env: Mapping[str, str]) -> Config:
    """All settings, read once at startup. A missing or wrong setting stops the app with a clear message."""

    def required(name: str) -> str:
        if not env.get(name):
            raise ValueError(f"Set {name} (see .env.example)")
        return env[name]

    def number(name: str, default: float) -> float:
        try:
            value = float(env.get(name) or default)
        except ValueError:
            value = -1
        if not math.isfinite(value) or value < 0:
            raise ValueError(f"{name} must be a positive number")
        return value

    opt_out_by = env.get("OPT_OUT_BY") or "phone"
    if opt_out_by not in ("phone", "shipment"):
        raise ValueError("OPT_OUT_BY must be phone or shipment")

    on_vercel = bool(env.get("VERCEL"))
    if on_vercel:
        required("JOBS_TOKEN")

    return Config(
        port=int(number("PORT", 3000)),
        database_url=required("DATABASE_URL"),
        tms_base_url=required("TMS_BASE_URL"),
        tms_api_key=required("TMS_API_KEY"),
        anthropic_api_key=env.get("ANTHROPIC_API_KEY") or None,
        app_secret=required("APP_SECRET"),
        console_password=required("CONSOLE_PASSWORD"),
        guest_access=env.get("GUEST_ACCESS") != "false",
        webhook_token=env.get("WEBHOOK_TOKEN") or None,
        on_vercel=on_vercel,
        jobs_token=env.get("JOBS_TOKEN") or None,
        eval_hooks=env.get("EVAL_HOOKS") == "true",
        opt_out_by=opt_out_by,
        poll_minutes=number("POLL_MINUTES", 10),
        outreach_max_age_hours=number("OUTREACH_MAX_AGE_HOURS", 48),
        outreach_per_hour=number("OUTREACH_PER_HOUR", 300),
        reminder_minutes=number("REMINDER_MINUTES", 120),
        desk_minutes=number("DESK_MINUTES", 120),
        usd_to_inr=number("USD_TO_INR", 90),
        whatsapp_inr_per_message=number("WHATSAPP_INR_PER_MESSAGE", 0.115),
    )
