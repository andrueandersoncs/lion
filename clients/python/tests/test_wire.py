from pathlib import Path
import random
import sys
import unittest
from fractions import Fraction

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from lion_client.wire import (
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


class WireCodecTest(unittest.TestCase):
    def test_rational_adt_bel_hole_unknown_and_escape_roundtrip_property(self) -> None:
        rng = random.Random(42)
        bels = [BEL_T, BEL_F, BEL_U, BEL_C]
        for i in range(200):
            n = rng.randint(-10000, 10000)
            d = rng.randint(1, 500)
            frac = Fraction(n, d)
            big = 9007199254740993 + 2 * i
            bel = bels[i % len(bels)]
            payload = {
                "ratio": frac,
                "big": big,
                "adt": LionAdt("Pair", (frac, LionHole(f"h{i}"), bel)),
                "unknown": LionUnknown(i),
                "list": [1, "x", None, True, False, frac, bel],
                "collision_rat": {"$rat": "not-a-rational"},
                "collision_escaped": {"$escaped": {"k": frac}},
                "collision_adt": {"$adt": "User", "args": [1], "extra": True},
                "collision_unknown": {"$unknown": "literal"},
                "collision_hole": {"$hole": "literal"},
                "collision_bel": {"$bel": [True, False], "note": "plain-dict"},
            }
            encoded = encode_wire(payload)
            # Every reserved $-tag key in user dicts must be escaped under `$escaped`.
            self.assertIn("$escaped", encoded["collision_rat"])
            self.assertIn("$escaped", encoded["collision_escaped"])
            self.assertIn("$escaped", encoded["collision_adt"])
            self.assertIn("$escaped", encoded["collision_unknown"])
            self.assertIn("$escaped", encoded["collision_hole"])
            self.assertIn("$escaped", encoded["collision_bel"])
            # Big ints above 2^53 - 1 encode via canonical `$rat`.
            self.assertEqual(encoded["big"], {"$rat": str(big)})
            restored = decode_wire(encoded)
            self.assertEqual(restored, payload)

    def test_canonical_wire_shapes_match_core(self) -> None:
        self.assertEqual(encode_wire(Fraction(1, 3)), {"$rat": "1/3"})
        self.assertEqual(encode_wire(Fraction(6, 2)), 3)
        self.assertEqual(encode_wire(True), True)
        self.assertEqual(encode_wire(False), False)
        self.assertEqual(encode_wire(LionAdt("Some", (Fraction(2, 5),))), {"$adt": "Some", "args": [{"$rat": "2/5"}]})
        self.assertEqual(encode_wire(LionUnknown(7)), {"$unknown": 7})
        self.assertEqual(encode_wire(LionHole("x")), {"$hole": "x"})
        self.assertEqual(encode_wire(LionBel(True, False)), {"$bel": [True, False]})
        self.assertEqual(decode_wire({"$rat": "1/3"}), Fraction(1, 3))
        self.assertEqual(decode_wire({"$rat": "1.25"}), Fraction(5, 4))

    def test_rejects_malformed_wire_tags(self) -> None:
        with self.assertRaises(ValueError):
            decode_wire({"$rat": 123})
        with self.assertRaises(ValueError):
            decode_wire({"$escaped": "bad"})
        with self.assertRaises(ValueError):
            decode_wire({"$unknown": True})
        with self.assertRaises(ValueError):
            decode_wire({"$hole": 42})
        with self.assertRaises(ValueError):
            decode_wire({"$bel": [1, 0]})


if __name__ == "__main__":
    unittest.main()
