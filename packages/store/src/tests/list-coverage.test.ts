import { expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { StoreError } from "../object-store.ts";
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
          bucket: "test",
          endpoint: "https://example.invalid",
          fetch: Object.assign(
            async () =>
              new Response(
                `<ListBucketResult><Contents><Key>${n}</Key></Contents>${tail}`
              ),
            { preconnect: globalThis.fetch.preconnect }
          ),
          region: "auto",
          secretAccessKey: "test",
        });
        await expect(store.list("")).rejects.toThrow(StoreError);
      }
    }),
  { arbitrary: { runs: 3 } }
);
