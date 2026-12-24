class TmsRejected(Exception):
    """The TMS understood the request and said no. Retrying will not help."""

    def __init__(self, status: int, code: str, message: str):
        super().__init__(f"TMS rejected the request ({status} {code}): {message}")
        self.status = status
        self.code = code


class TmsUnavailable(Exception):
    """We ran out of retries. A write may or may not have been applied."""

    def __init__(self, attempts: int, last_problem: str):
        super().__init__(f"TMS unavailable after {attempts} attempts: {last_problem}")
        self.last_problem = last_problem
