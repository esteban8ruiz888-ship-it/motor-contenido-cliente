import { describe, expect, it } from "vitest";
import { chromePath, DEFAULT_CHROME_PATH } from "../../src/carousel/chrome.ts";

const none = () => false;

describe("chromePath per operating system", () => {
  it("CHROME_PATH always wins", () => {
    expect(chromePath({ CHROME_PATH: " C:\\x\\chrome.exe " }, "win32", none)).toBe("C:\\x\\chrome.exe");
  });

  it("macOS uses the app bundle", () => {
    expect(chromePath({}, "darwin", none)).toBe(DEFAULT_CHROME_PATH);
  });

  it("Windows picks the first chrome.exe that exists: Program Files, then x86, then the user's AppData", () => {
    const env = { ProgramFiles: "C:\\Program Files", "ProgramFiles(x86)": "C:\\Program Files (x86)", LOCALAPPDATA: "C:\\Users\\ana\\AppData\\Local" };
    const local = "C:\\Users\\ana\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe";
    expect(chromePath(env, "win32", (p) => p === local)).toBe(local);
    const x86 = "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe";
    expect(chromePath(env, "win32", (p) => p === x86 || p === local)).toBe(x86);
  });

  it("Windows without Chrome installed falls back to the standard Program Files path (the render then fails with a clear error)", () => {
    expect(chromePath({}, "win32", none)).toBe("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe");
  });

  it("Linux uses google-chrome from the PATH", () => {
    expect(chromePath({}, "linux", none)).toBe("google-chrome");
  });
});
