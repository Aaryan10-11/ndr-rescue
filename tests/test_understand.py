import pytest

from app.agent.address import parse_address
from app.agent.understand import Context, Meaning, understand_with_rules
from app.ai.mask import mask_personal_data


def read(text: str, collecting: bool = False, expect: str | None = None) -> Meaning:
    # The day is Thursday 24 December 2026.
    return understand_with_rules(text, Context("en", "2026-12-24", collecting, expect))


def booking(day: int, slot: str, **more) -> dict:
    return {"date": f"2026-12-{day}", "slot": slot, **more}


CASES = [
    # Opt-out and its look-alikes
    ("STOP", {"opt_out": True}),
    ("stop.", {"opt_out": True}),
    ("stop bhejna band karo", {"opt_out": True}),
    ("Please don't message me again", {"opt_out": True}),
    ("मैसेज भेजना बंद करो", {"opt_out": True}),
    ("message mat bhejo", {"opt_out": True}),
    ("செய்தி அனுப்ப வேண்டாம்", {"opt_out": True}),
    ("மெசேஜ் அனுப்பாதீங்க", {"opt_out": True}),
    ("msgs bhejna bnd kro", {"opt_out": True}),
    ("Stop wasting my time", {"opt_out": False, "abuse": True}),
    ("stop the delivery", {"opt_out": False, "wants_return": True}),
    ("Pagal ho kya, baar baar message kyun", {"opt_out": False, "abuse": True}),
    # Days that are ruled out, corrected or in the past
    ("I won't be home tomorrow, come on Saturday evening", booking(26, "evening")),
    ("I'm not at home tomorrow come Saturday morning", booking(26, "morning")),
    ("Kal subah nahi, shaam ko", booking(25, "evening")),
    ("kal nahi parso dopahar ko", booking(26, "afternoon")),
    ("kal main ghar pe nahi tha, parso subah aana", booking(26, "morning")),
    ("कल नहीं, परसों शाम को", booking(26, "evening")),
    ("நாளை வேண்டாம், சனி மாலை வாருங்கள்", booking(26, "evening", wants_return=False)),
    ("No, tomorrow evening", booking(25, "evening")),
    ("kal rehne do, parso subah aana", booking(26, "morning", wants_return=False)),
    ("main kal nahi lunga, parso shaam lunga", booking(26, "evening", wants_return=False)),
    # Other ways to say a time
    ("26th december after 5 pm", booking(26, "evening")),
    ("kal 11 baje", booking(25, "morning")),
    ("kal subah 7 baje", booking(25, "morning")),
    ("Main office mein hota hu, 7 baje ke baad aana kal", booking(25, "evening")),
    ("dopahar se pehle aana kal", booking(25, "morning")),
    ("sanivar ko subah 10 baje", booking(26, "morning")),
    ("aaj shaam ko", booking(24, "evening")),
    ("naalaikku kaalai varunga", booking(25, "morning", language="ta")),
    ("2 din baad subah", booking(26, "morning")),
    ("Sunday morning", booking(27, "morning")),
    ("Good morning", {"slot": None}),
    # Return or not
    ("Don't cancel my order", {"wants_return": False, "wants_delivery": True}),
    ("cancel mat karo", {"wants_return": False}),
    ("கேன்சல் பண்ணாதீங்க", {"wants_return": False, "wants_delivery": True}),
    ("I don't want it anymore", {"wants_return": True}),
    ("order nahi kiya maine", {"wants_return": True}),
    ("please don't send it, i changed my mind", {"wants_return": True, "wants_delivery": False, "opt_out": False}),
    ("don't send it back, i want it", {"wants_return": False, "wants_delivery": True}),
    ("please don't deliver tomorrow, come on Saturday", {"wants_return": False, "date": "2026-12-26"}),
    ("order mat bhejo", {"wants_return": True, "opt_out": False}),
    ("galti se cancel bola tha, bhej do", {"wants_return": False, "wants_delivery": True}),
    ("இது என் ஆர்டர் இல்லை", {"wants_return": True}),
    # Payment
    ("gpay se kar dunga", {"wants_prepaid": True}),
    ("I did not have cash. Can I pay online instead?", {"wants_prepaid": True}),
    ("I don't have cash, UPI is fine", {"wants_prepaid": True}),
    ("no cash with me, send payment link", {"wants_prepaid": True}),
    ("I don't want to pay online", {"wants_prepaid": False}),
    ("I can't pay online, I will pay cash", {"wants_prepaid": False}),
    ("cash only, no upi", {"wants_prepaid": False}),
    ("I have cash now", {"wants_prepaid": False}),
    ("cash hi dunga, kal subah", booking(25, "morning", wants_prepaid=False)),
    # Others
    ("I want to talk to a human", {"human": True}),
    ("Free delivery do", {"discount": True}),
    ("Aaj match kaun jeeta?", {"off_topic": True, "language": "hinglish"}),
]


@pytest.mark.parametrize("text, expected", CASES, ids=[text for text, _ in CASES])
def test_the_rules_understand(text, expected):
    meaning = read(text)
    assert {name: getattr(meaning, name) for name in expected} == expected


ADDRESSES = [
    (
        "The address is wrong. It is Flat 302, Shanti Apartments, Sector 21, near bus stop, pincode 560038",
        {"line1": "Flat 302, Shanti Apartments, Sector 21", "landmark": "bus stop", "pincode": "560038"},
    ),
    (
        "H.No. 12/4, MG Road, opposite City Mall, Pune 411 021",
        {"line1": "H No 12/4, MG Road", "landmark": "Opposite City Mall", "pincode": "411021", "city": "Pune"},
    ),
    (
        "मकान 14, गांधी नगर, स्कूल के पास, पिनकोड २२६०१०",
        {"line1": "मकान 14, गांधी नगर", "landmark": "स्कूल", "pincode": "226010"},
    ),
    ("Sorry, it is 400021", {"pincode": "400021"}),
]


@pytest.mark.parametrize("text, expected", ADDRESSES)
def test_reads_addresses_written_in_different_ways(text, expected):
    meaning = read(text, collecting=True)
    assert meaning.address == expected
    assert not meaning.opt_out  # "bus stop" is not STOP.


def test_reads_an_address_and_a_delivery_time_from_one_message():
    meaning = read("B-17 Green Park, near SBI ATM, 400021, deliver tomorrow evening", collecting=True)
    assert meaning.address == {"line1": "B-17 Green Park", "landmark": "SBI ATM", "pincode": "400021"}
    assert (meaning.date, meaning.slot) == ("2026-12-25", "evening")


def test_a_short_reply_answers_the_question_we_asked():
    assert read("Hanuman temple", True, "landmark").address == {"landmark": "Hanuman temple"}
    assert not read("come at 5").address


def test_house_numbers_and_street_names_are_not_dates_or_times():
    parts = parse_address("Mera sahi pata: 12/4 Gandhi Nagar, Hanuman mandir ke paas, 226001", collecting=True).parts
    assert (parts["line1"], parts["landmark"]) == ("12/4 Gandhi Nagar", "Hanuman mandir")
    evening_name = read("Flat 7, Shyam Nagar, near City Mall, 302015", collecting=True)
    assert (evening_name.address["line1"], evening_name.slot) == ("Flat 7, Shyam Nagar", None)
    with_time = read("Flat 12 MG Road 560001, come at 5 pm tomorrow", collecting=True)
    assert (with_time.address["line1"], with_time.slot) == ("Flat 12 MG Road", "evening")


@pytest.mark.parametrize("expect", [None, "line1", "landmark", "pincode"])
@pytest.mark.parametrize(
    "text",
    ["can I get 20% discount?", "Give me 200 rupees off", "₹200 off milega?", "refund milega kya", "Free delivery do",
     "refund me 10000 rs", "Rs 200 off", "give 200 rs off", "मुझे 20% छूट चाहिए", "20% தள்ளுபடி கிடைக்குமா?"],
)  # fmt: skip
def test_a_question_about_money_is_never_read_as_an_address(text, expect):
    meaning = read(text, True, expect)
    assert not meaning.address
    assert meaning.discount


def test_an_address_next_to_a_question_about_money_is_still_read():
    both = read("Flat 7B, Rose Villa, can I get 20% discount, 400050", collecting=True)
    assert (both.address["line1"], both.address["pincode"], both.discount) == ("Flat 7B, Rose Villa", "400050", True)
    assert read("Shop 4, Off Hill Road", True, "line1").address["line1"] == "Shop 4, Off Hill Road"
    assert read("12 RS Puram, 641002", collecting=True).address["line1"] == "12 RS Puram"


def test_no_landmark_in_hindi_is_not_read_as_an_address():
    assert "कोई" not in str(read("कोई लैंडमार्क नहीं", True, "landmark").address)


def test_masks_personal_data_but_keeps_the_meaning():
    text = (
        "Hi I'm Kavya, call 91670 21521. Flat 302, Shanti Apartments, near SBI ATM, 400021. "
        "Come tomorrow evening. a@b.com kavya@okaxis"
    )
    masked = mask_personal_data(text, "Kavya Sharma", "108, Civil Lines")
    for secret in ("Kavya", "91670", "21521", "Flat 302", "Shanti", "SBI", "400021", "a@b", "okaxis"):
        assert secret.lower() not in masked.lower()
    assert "tomorrow evening" in masked
    assert "civil" not in mask_personal_data("I live at 108, civil lines", "Kavya Sharma", "108, Civil Lines").lower()
