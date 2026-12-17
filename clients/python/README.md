# lionlang-client (Python SDK)

Zero-dependency Python client for `@lionlang/server` (HTTP + SSE `watch` + lossless `@lionlang/core` collision-safe wire codec for `$rat`, `$escaped`, `$adt`, `$unknown`, `$hole`, `$bel`).

```python
from fractions import Fraction
from lion_client import LionClient

client = LionClient("http://127.0.0.1:4100")
client.commit(
    [
        "begin",
        ["rel", "price", ["quote", ["str", "rat"]]],
        ["fact", "price", ["quote", "a1"], Fraction(1, 3)],
    ]
)
res = client.eval(["query", ["price", ["quote", "a1"], "?amt"]])
assert res["value"] == [{"?amt": Fraction(1, 3)}]
```
