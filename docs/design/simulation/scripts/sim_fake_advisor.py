"""SIMULATION ONLY fake advisor (not a real reviewer). Deterministic canned advice."""
class _Fake:
    advisor_id = "sim-fake-advisor@0"
    def advise(self, request):
        if request.stage == "INTAKE":
            return {"verdict": "UNCLASSIFIED", "summary": "FAKE framing: compare motif vs no-motif binding; consider sequence confounders."}
        if request.stage == "WORK" and (request.step or {}).get("id") == "prior":
            return {"verdict": "CONCERNS", "summary": "FAKE: prior-work step has no literature source.",
                    "concerns": ["No literature evidence was retrieved (literature module unavailable)."],
                    "suggestions": ["Retry literature when available or state the gap in limitations."]}
        return {"verdict": "SUPPORTED_WITH_LIMITATIONS", "summary": "FAKE: analysis consistent with question; synthetic library.",
                "concerns": ["Synthetic peptide library; no in vivo inference."], "suggestions": []}
def build(options):
    return _Fake()
