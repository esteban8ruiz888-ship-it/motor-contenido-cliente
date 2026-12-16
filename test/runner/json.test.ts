import { describe, expect, it } from "vitest";
import { extractJson } from "../../src/runner/json.ts";

describe("extractJson", () => {
  it("parses plain, fenced and prose-wrapped JSON, arrays included", () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 });
    expect(extractJson('x\n```json\n[1,2]\n```')).toEqual([1, 2]);
    expect(extractJson('Result: {"a":{"b":2}} bye')).toEqual({ a: { b: 2 } });
    expect(extractJson('Items: [{"k":1}] ok')).toEqual([{ k: 1 }]);
  });
  it("throws when there is no JSON", () => {
    expect(() => extractJson("nothing here")).toThrow();
  });
});
