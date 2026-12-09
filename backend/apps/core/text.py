"""Normalizzazione del testo per ricerca e riconoscimento duplicati."""

from __future__ import annotations

import re
import unicodedata
from difflib import SequenceMatcher

_SPACES = re.compile(r"\s+")
_PUNCT = re.compile(r"[^\w\s]")


def normalize(text: str) -> str:
    """Minuscole, senza accenti, senza punteggiatura, spazi compattati."""
    decomposed = unicodedata.normalize("NFKD", text or "")
    no_accents = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    cleaned = _PUNCT.sub(" ", no_accents.lower())
    return _SPACES.sub(" ", cleaned).strip()


def similarity(a: str, b: str) -> float:
    return SequenceMatcher(None, normalize(a), normalize(b)).ratio()


def _singular_stem(word: str) -> str:
    # Riduzione molto prudente di plurali italiani comuni (pomodori -> pomodor).
    return word[:-1] if len(word) > 4 and word[-1] in "aeio" else word


def stems(text: str) -> set[str]:
    return {_singular_stem(w) for w in normalize(text).split() if len(w) > 2}


def likely_duplicate(candidate: str, existing: str, threshold: float = 0.85) -> bool:
    """Possibile duplicato: non implica fusione automatica, serve solo a segnalarlo."""
    a, b = normalize(candidate), normalize(existing)
    if not a or not b:
        return False
    if a == b:
        return True
    if stems(a) and stems(a) == stems(b):
        return True
    return SequenceMatcher(None, a, b).ratio() >= threshold
