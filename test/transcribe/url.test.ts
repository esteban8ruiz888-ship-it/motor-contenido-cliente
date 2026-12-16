import { describe, expect, it } from "vitest";
import { isAllowedVideoUrl } from "../../src/transcribe/url.ts";

describe("isAllowedVideoUrl", () => {
  it.each([
    "https://scontent-mia3-1.cdninstagram.com/v/t50/clip.mp4?x=1",
    "https://cdninstagram.com/v/clip.mp4",
    "https://video.fbcdn.net/v/clip.mp4",
    "https://fbcdn.net/clip.mp4",
    "https://SCONTENT.CDNINSTAGRAM.COM/clip.mp4",
  ])("allows %s", (url) => {
    expect(isAllowedVideoUrl(url)).toBe(true);
  });

  it.each([
    "http://scontent.cdninstagram.com/clip.mp4",
    "https://cdninstagram.com.evil.com/clip.mp4",
    "https://evilcdninstagram.com/clip.mp4",
    "https://evilfbcdn.net/clip.mp4",
    "https://fbcdn.net.evil.com/clip.mp4",
    "https://evil.com/cdninstagram.com/clip.mp4",
    "https://cdninstagram.com@evil.com/clip.mp4",
    "https://user:pw@scontent.cdninstagram.com/clip.mp4",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "ftp://scontent.cdninstagram.com/clip.mp4",
    "data:video/mp4;base64,AAAA",
    "",
    "not a url",
    "-i https://scontent.cdninstagram.com/x.mp4",
  ])("refuses %s", (url) => {
    expect(isAllowedVideoUrl(url)).toBe(false);
  });
});
