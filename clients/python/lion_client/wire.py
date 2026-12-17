"""Lossless collision-safe JSON wire codec matching `@lionlang/core`.

Maps Lion's canonical wire tags (`$rat`, `$escaped`, `$adt`, `$unknown`,
`$hole`, `$bel`) <-> Python native values (`fractions.Fraction`, `int`,
`LionAdt`, `LionUnknown`, `LionHole`, `LionBel`).
"""

from __future__ import annotations

from dataclasses import dataclass
from fractions import Fraction
from typing import Any

RAT_TAG = "$rat"
ESCAPED_TAG = "$escaped"
ADT_TAG = "$adt"
UNKNOWN_TAG = "$unknown"
HOLE_TAG = "$hole"
BEL_TAG = "$bel"

WIRE_TAGS = frozenset(
    {RAT_TAG, ESCAPED_TAG, ADT_TAG, UNKNOWN_TAG, HOLE_TAG, BEL_TAG}
)

SAFE_INT_MIN = -9007199254740991
SAFE_INT_MAX = 9007199254740991


@dataclass(frozen=True)
class LionAdt:
    """Canonical Lion algebraic data type value (`["adt", ctor, ...args]`)."""

    ctor: str
    args: tuple[Any, ...] = ()


@dataclass(frozen=True)
class LionUnknown:
    """Canonical Lion Skolem / existential unknown value."""

    id: int


@dataclass(frozen=True)
class LionHole:
    """Canonical Lion typed hole value (`["hole", label]`)."""

    label: str = "_"


@dataclass(frozen=True)
class LionBel:
    """Canonical Lion 4-valued epistemic bilattice truth value."""

    lo: bool
    hi: bool


BEL_T = LionBel(True, True)
BEL_F = LionBel(False, False)
BEL_U = LionBel(False, True)
BEL_C = LionBel(True, False)


def _format_rational(value: Fraction) -> str:
    if value.denominator == 1:
        return str(value.numerator)
    return f"{value.numerator}/{value.denominator}"


def encode_wire(value: Any) -> Any:
    """Encodes Python values into `@lionlang/core`'s canonical lossless wire JSON shape."""
    if isinstance(value, bool):
        return value
    if isinstance(value, int):
        if SAFE_INT_MIN <= value <= SAFE_INT_MAX:
            return value
        return {RAT_TAG: str(value)}
    if isinstance(value, Fraction):
        if (
            value.denominator == 1
            and SAFE_INT_MIN <= value.numerator <= SAFE_INT_MAX
        ):
            return int(value.numerator)
        return {RAT_TAG: _format_rational(value)}
    if isinstance(value, LionAdt):
        return {ADT_TAG: value.ctor, "args": [encode_wire(a) for a in value.args]}
    if isinstance(value, LionUnknown):
        return {UNKNOWN_TAG: value.id}
    if isinstance(value, LionHole):
        return {HOLE_TAG: value.label}
    if isinstance(value, LionBel):
        return {BEL_TAG: [value.lo, value.hi]}
    if isinstance(value, (list, tuple)):
        return [encode_wire(item) for item in value]
    if isinstance(value, dict):
        out = {str(k): encode_wire(v) for k, v in value.items()}
        if any(k in WIRE_TAGS for k in out):
            return {ESCAPED_TAG: out}
        return out
    return value


def decode_wire(value: Any) -> Any:
    """Decodes `@lionlang/core` wire JSON values back to exact Python representations."""
    if isinstance(value, list):
        return [decode_wire(item) for item in value]
    if isinstance(value, dict):
        n = len(value)
        if n == 1 and ESCAPED_TAG in value:
            inner = value[ESCAPED_TAG]
            if not isinstance(inner, dict):
                raise ValueError(f"Invalid wire escaped payload: {inner!r}")
            return {k: decode_wire(v) for k, v in inner.items()}
        if n == 1 and RAT_TAG in value:
            raw = value[RAT_TAG]
            if not isinstance(raw, str):
                raise ValueError(f"Invalid wire rational payload: {raw!r}")
            return Fraction(raw.strip())
        if n == 2 and ADT_TAG in value and "args" in value:
            ctor = value[ADT_TAG]
            args = value["args"]
            if not isinstance(ctor, str) or not isinstance(args, list):
                raise ValueError(f"Invalid wire ADT payload: {value!r}")
            return LionAdt(ctor, tuple(decode_wire(a) for a in args))
        if n == 1 and UNKNOWN_TAG in value:
            uid = value[UNKNOWN_TAG]
            if isinstance(uid, bool) or not isinstance(uid, int):
                raise ValueError(f"Invalid wire unknown payload: {uid!r}")
            return LionUnknown(uid)
        if n == 1 and HOLE_TAG in value:
            label = value[HOLE_TAG]
            if not isinstance(label, str):
                raise ValueError(f"Invalid wire hole payload: {label!r}")
            return LionHole(label)
        if n == 1 and BEL_TAG in value:
            pair = value[BEL_TAG]
            if (
                not isinstance(pair, list)
                or len(pair) != 2
                or not isinstance(pair[0], bool)
                or not isinstance(pair[1], bool)
            ):
                raise ValueError(f"Invalid wire Bel payload: {pair!r}")
            return LionBel(pair[0], pair[1])
        return {k: decode_wire(v) for k, v in value.items()}
    return value
