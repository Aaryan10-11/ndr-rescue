import pytest

from app.config import read_config
from app.tenants import seal, unseal

NEEDED = ("TMS_BASE_URL", "TMS_API_KEY", "CONSOLE_PASSWORD", "APP_SECRET", "DATABASE_URL")
SETTINGS = {name: "x" for name in NEEDED}


@pytest.mark.parametrize("name", NEEDED)
def test_a_missing_setting_stops_the_app_with_its_name(name):
    with pytest.raises(ValueError, match=f"Set {name}"):
        read_config({**SETTINGS, name: ""})


def test_vercel_needs_a_token_for_the_scheduler():
    with pytest.raises(ValueError, match="Set JOBS_TOKEN"):
        read_config({**SETTINGS, "VERCEL": "1"})


@pytest.mark.parametrize("value", ["-1", "abc", "nan", "inf"])
def test_a_wrong_number_is_refused(value):
    with pytest.raises(ValueError, match="REMINDER_MINUTES"):
        read_config({**SETTINGS, "REMINDER_MINUTES": value})


def test_zero_is_a_real_number_and_not_a_missing_one():
    assert read_config({**SETTINGS, "OUTREACH_PER_HOUR": "0"}).outreach_per_hour == 0


def test_a_sealed_key_opens_only_with_the_same_secret():
    sealed = seal("tms-key", "secret")
    assert "tms-key" not in sealed
    assert unseal(sealed, "secret") == "tms-key"
    assert unseal(sealed, "other") is None
    assert unseal("AAAA" + sealed[4:], "secret") is None
