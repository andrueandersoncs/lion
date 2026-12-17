"""Zero-dependency Python client SDK for Lion."""

from .client import (
    LionClient,
    LionClientError,
    LionConflictError,
    LionLimitError,
    LionPermissionError,
)
from .wire import (
    BEL_C,
    BEL_F,
    BEL_T,
    BEL_U,
    LionAdt,
    LionBel,
    LionHole,
    LionUnknown,
    decode_wire,
    encode_wire,
)

__all__ = [
    "BEL_C",
    "BEL_F",
    "BEL_T",
    "BEL_U",
    "LionAdt",
    "LionBel",
    "LionClient",
    "LionClientError",
    "LionConflictError",
    "LionHole",
    "LionLimitError",
    "LionPermissionError",
    "LionUnknown",
    "decode_wire",
    "encode_wire",
]
