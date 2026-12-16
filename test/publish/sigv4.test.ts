import { describe, expect, it } from "vitest";
import { presignUrl, signRequest } from "../../src/publish/sigv4.ts";

// Values from AWS's public SigV4 documentation for S3 (examplebucket).
const creds = { accessKeyId: "AKIAIOSFODNN7EXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY" };
const DATE = new Date("2013-05-24T00:00:00Z");

describe("presignUrl", () => {
  it("matches the AWS documented presigned GET example", () => {
    const url = presignUrl({ ...creds, method: "GET", host: "examplebucket.s3.amazonaws.com", path: "/test.txt", region: "us-east-1", service: "s3", expiresSec: 86400, date: DATE });
    expect(url).toBe(
      "https://examplebucket.s3.amazonaws.com/test.txt?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request&X-Amz-Date=20130524T000000Z&X-Amz-Expires=86400&X-Amz-SignedHeaders=host&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404",
    );
  });

  it("refuses an expiry of zero or above the 7 days S3 allows", () => {
    const base = { ...creds, method: "GET" as const, host: "h.example", path: "/a", region: "auto", service: "s3", date: DATE };
    expect(() => presignUrl({ ...base, expiresSec: 604801 })).toThrow(/expires/i);
    expect(() => presignUrl({ ...base, expiresSec: 0 })).toThrow(/expires/i);
  });

  it("encodes path segments once", () => {
    const url = presignUrl({ ...creds, method: "GET", host: "h.example", path: "/b/a b+c.mp4", region: "auto", service: "s3", expiresSec: 60, date: DATE });
    expect(url).toContain("/b/a%20b%2Bc.mp4?");
  });
});

describe("signRequest", () => {
  it("matches the AWS documented GET with Range example", () => {
    const headers = signRequest({
      ...creds,
      method: "GET",
      host: "examplebucket.s3.amazonaws.com",
      path: "/test.txt",
      region: "us-east-1",
      service: "s3",
      date: DATE,
      payloadHash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      headers: { range: "bytes=0-9" },
    });
    expect(headers.authorization).toBe(
      "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request,SignedHeaders=host;range;x-amz-content-sha256;x-amz-date,Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
    );
    expect(headers["x-amz-date"]).toBe("20130524T000000Z");
    expect(headers["x-amz-content-sha256"]).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  });

  it("signs PUT and DELETE with the unsigned-payload marker by default", () => {
    for (const method of ["PUT", "DELETE"] as const) {
      const h = signRequest({ ...creds, method, host: "h.example", path: "/b/k", region: "auto", service: "s3", date: DATE });
      expect(h["x-amz-content-sha256"]).toBe("UNSIGNED-PAYLOAD");
      expect(h.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE\/20130524\/auto\/s3\/aws4_request,SignedHeaders=host;x-amz-content-sha256;x-amz-date,Signature=[0-9a-f]{64}$/);
    }
  });

  it("changes the signature when the method changes", () => {
    const a = signRequest({ ...creds, method: "PUT", host: "h.example", path: "/b/k", region: "auto", service: "s3", date: DATE });
    const b = signRequest({ ...creds, method: "DELETE", host: "h.example", path: "/b/k", region: "auto", service: "s3", date: DATE });
    expect(a.authorization).not.toBe(b.authorization);
  });
});
