// Generated from specs/mod-lib-encoding.lion.json by `bun run extract`. Do not edit by hand.
// biome-ignore-all lint/suspicious/noBitwiseOperators: FIPS 180-4 SHA-256 requires 32-bit bitwise arithmetic.
/**
 * UTF-8, base64, hex, and URL percent-encoding helpers for Lion stdlib.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] encoded byte length is non-negative (proved: true, proof/valid?: true)
 */

/** Pure synchronous FIPS 180-4 SHA-256 and UTF-8 Base64 helpers. Runs identically in Node, Bun, Cloudflare Workers, and browser Web Workers with zero async yields so it works seamlessly inside Datalog rules. */
const SHA256_K = new Uint32Array([
  1_116_352_408, 1_899_447_441, 3_049_323_471, 3_921_009_573, 961_987_163,
  1_508_970_993, 2_453_635_748, 2_870_763_221, 3_624_381_080, 310_598_401,
  607_225_278, 1_426_881_987, 1_925_078_388, 2_162_078_206, 2_614_888_103,
  3_248_222_580, 3_835_390_401, 4_022_224_774, 264_347_078, 604_807_628,
  770_255_983, 1_249_150_122, 1_555_081_692, 1_996_064_986, 2_554_220_882,
  2_821_834_349, 2_952_996_808, 3_210_313_671, 3_336_571_891, 3_584_528_711,
  113_926_993, 338_241_895, 666_307_205, 773_529_912, 1_294_757_372,
  1_396_182_291, 1_695_183_700, 1_986_661_051, 2_177_026_350, 2_456_956_037,
  2_730_485_921, 2_820_302_411, 3_259_730_800, 3_345_764_771, 3_516_065_817,
  3_600_352_804, 4_094_571_909, 275_423_344, 430_227_734, 506_948_616,
  659_060_556, 883_997_877, 958_139_571, 1_322_822_218, 1_537_002_063,
  1_747_873_779, 1_955_562_222, 2_024_104_815, 2_227_730_452, 2_361_852_424,
  2_428_436_474, 2_756_734_187, 3_204_031_479, 3_329_325_298,
]);

const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

/** Computes lowercase 64-character hex SHA-256 of UTF-8 `text`. */
export const sha256Sync = (text: string): string => {
  const input = new TextEncoder().encode(text);
  const bitLen = BigInt(input.length) * 8n;
  const paddedLen = Math.ceil((input.length + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(input);
  buf[input.length] = 128;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, Number((bitLen >> 32n) & 0xffffffffn), false);
  view.setUint32(paddedLen - 4, Number(bitLen & 0xffffffffn), false);
  let h0 = 1_779_033_703;
  let h1 = 3_144_134_277;
  let h2 = 1_013_904_242;
  let h3 = 2_773_480_762;
  let h4 = 1_359_893_119;
  let h5 = 2_600_822_924;
  let h6 = 528_734_635;
  let h7 = 1_541_459_225;
  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const w15 = w[i - 15] as number;
      const w2 = w[i - 2] as number;
      const s0 = rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3);
      const s1 = rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10);
      w[i] = ((w[i - 16] as number) + s0 + (w[i - 7] as number) + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 =
        (h + S1 + ch + (SHA256_K[i] as number) + (w[i] as number)) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((word) => word.toString(16).padStart(8, "0"))
    .join("");
};

export const bytesToBase64 = (bytes: Uint8Array): string => {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
};

export const base64ToBytes = (encoded: string): Uint8Array => {
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
};

/** Encodes UTF-8 `text` as standard Base64. */
export const base64EncodeUtf8 = (text: string): string =>
  bytesToBase64(new TextEncoder().encode(text));

/** Decodes standard Base64 into a UTF-8 string, or undefined if malformed. */
export const base64DecodeUtf8 = (encoded: string): string | undefined => {
  if (encoded.length % 4 !== 0 || !BASE64_PATTERN.test(encoded)) {
    return undefined;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(
      base64ToBytes(encoded)
    );
  } catch {
    return undefined;
  }
};

const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;
