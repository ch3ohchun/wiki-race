import { describe, expect, it } from "vitest";
import { sanitizeHtml } from "./sanitize";

const malicious = `<div>
  <script>alert('xss')</script>
  <p onclick="steal()">Hello <a href="javascript:evil()">bad link</a></p>
  <iframe src="https://evil.example"></iframe>
  <img src="x" onerror="hack()">
  <a href="./Science">safe link</a>
  <style>body{display:none}</style>
</div>`;

describe("sanitizeHtml", () => {
  const out = sanitizeHtml(malicious);

  it("drops <script> and its content", () => {
    expect(out).not.toContain("<script");
    expect(out).not.toContain("alert(");
  });

  it("drops <style> and <iframe>", () => {
    expect(out).not.toContain("<style");
    expect(out).not.toContain("<iframe");
  });

  it("strips event-handler attributes", () => {
    expect(out).not.toContain("onclick");
    expect(out).not.toContain("onerror");
  });

  it("strips javascript: URLs", () => {
    expect(out.toLowerCase()).not.toContain("javascript:");
  });

  it("keeps safe anchors and text", () => {
    expect(out).toContain("safe link");
    expect(out).toContain('href="./Science"');
    expect(out).toContain("Hello");
  });

  it("escapes stray angle brackets in text without double-encoding entities", () => {
    const html = sanitizeHtml("<p>1 &lt; 2 &amp; 3 &gt; 0</p>");
    expect(html).toBe("<p>1 &lt; 2 &amp; 3 &gt; 0</p>");
  });

  it("strips the leading <!DOCTYPE html> from REST with_html payloads", () => {
    const html = sanitizeHtml('<!DOCTYPE html>\n<section><p>Body</p></section>');
    expect(html).not.toContain("DOCTYPE");
    expect(html).toContain("<section><p>Body</p></section>");
  });
});
