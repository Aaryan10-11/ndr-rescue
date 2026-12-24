"""Delivery dates in India. A date is text such as "2026-12-24", the way the TMS writes it."""

from datetime import date, datetime, timedelta, timezone

SLOTS = ["morning", "afternoon", "evening"]
# After this hour in India, today's slot can no longer be promised.
TODAY_CUTOFF = {"morning": 10, "afternoon": 14, "evening": 18}
INDIA = timezone(timedelta(hours=5, minutes=30))
SUNDAY = 6


def india_date(now: datetime) -> str:
    return now.astimezone(INDIA).date().isoformat()


def india_hour(now: datetime) -> int:
    return now.astimezone(INDIA).hour


def weekday(day: str) -> int:
    """Monday is 0, Sunday is 6."""
    return date.fromisoformat(day).weekday()


def add_days(day: str, days: int) -> str:
    return (date.fromisoformat(day) + timedelta(days=days)).isoformat()


def date_problem(day: str, slot: str | None, now: datetime) -> str | None:
    """
    TMS rule: today to 3 days ahead, never Sunday. We add: not a slot that is nearly over.
    Returns "past", "too_far", "sunday", "slot_over", or None when the date is fine.
    """
    today = india_date(now)
    if day < today:
        return "past"
    if day > add_days(today, 3):
        return "too_far"
    if weekday(day) == SUNDAY:
        return "sunday"
    if day == today and india_hour(now) >= TODAY_CUTOFF[slot or "evening"]:
        return "slot_over"
    return None


def nearest_date(wanted: str, slot: str | None, now: datetime) -> str:
    """The allowed date closest to the one asked for. Later wins a tie."""
    days = [add_days(india_date(now), n) for n in (3, 2, 1, 0)]
    allowed = [day for day in days if not date_problem(day, slot, now)]
    return min(allowed, key=lambda day: abs(date.fromisoformat(day) - date.fromisoformat(wanted)))
