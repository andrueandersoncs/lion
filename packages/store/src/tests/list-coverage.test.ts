import { expect, it } from "@effect/vitest";
import { Effect, Exit, Schema } from "effect";
import { S3ObjectStore } from "../s3-object-store.ts";

it.effect.prop(
  "a cut listing or missing continuation cannot certify that there are no more keys",
  { n: Schema.Int },
  ({ n }) =>
    Effect.promise(async () => {
      for (const tail of [
        "",
        "<IsTruncated>true</IsTruncated></ListBucketResult>",
        "<IsTruncated>false</IsTruncated>",
        "<IsTruncated>false</IsTruncated><IsTruncated>true</IsTruncated></ListBucketResult>",
        "<KeyCount>2</KeyCount><IsTruncated>false</IsTruncated></ListBucketResult>",
        "<Key>lost<IsTruncated>false</IsTruncated></ListBucketResult>",
        "<IsTruncated>true</IsTruncated><NextContinuationToken> </NextContinuationToken></ListBucketResult>",
      ]) {
        const store = new S3ObjectStore({
          accessKeyId: "test",
          secretAccessKey: "test",
          region: "auto",
          endpoint: "https://example.invalid",
          bucket: "test",
          fetch: Object.assign(
            async () =>
              new Response(
                `<ListBucketResult><Contents><Key>${n}</Key></Contents>${tail}`
              ),
            { preconnect: globalThis.fetch.preconnect }
          ),
        });
        expect(
          Exit.isFailure(await Effect.runPromiseExit(store.list("")))
        ).toBe(true);
      }
    }),
  { arbitrary: { runs: 3 } }
);
