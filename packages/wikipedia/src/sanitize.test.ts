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

  it("keeps only freely licensed images: Wikimedia Commons files and rendered math", () => {
    const commons = "//upload.wikimedia.org/wikipedia/commons/a/ab/Ship.jpg";
    const commonsThumb = "//thumb.wikimedia.org/wikipedia/commons/thumb/a/ab/Ship.jpg/250px-Ship.jpg";
    const math = "https://wikimedia.org/api/rest_v1/media/math/render/svg/abc123";
    for (const src of [commons, commonsThumb, math]) {
      expect(sanitizeHtml(`<img src="${src}" alt="x">`), src).toContain("<img");
    }
    // A wiki's own uploads (often fair-use posters, logos, covers) are dropped.
    for (const src of [
      "//upload.wikimedia.org/wikipedia/en/2/2e/Poster.jpg",
      "//thumb.wikimedia.org/wikipedia/zh/thumb/a/a9/Logo.png/250px-Logo.png",
      "https://example.com/picture.jpg",
    ]) {
      expect(sanitizeHtml(`<p>a<img src="${src}" alt="x">b</p>`), src).toBe("<p>ab</p>");
    }
  });

  it("drops a figure whose image was dropped, caption and all", () => {
    const poster = '<figure><a href="./File:Poster.jpg"><img src="//upload.wikimedia.org/wikipedia/en/2/2e/Poster.jpg"></a><figcaption>Theatrical release poster</figcaption></figure>';
    expect(sanitizeHtml(`<p>before</p>${poster}<p>after</p>`)).toBe("<p>before</p><p>after</p>");
    const free = '<figure><img src="//upload.wikimedia.org/wikipedia/commons/a/ab/Ship.jpg"><figcaption>A ship</figcaption></figure>';
    expect(sanitizeHtml(free)).toContain("A ship");
  });

  it("strips javascript: URLs hidden with tabs, newlines, control characters or entities", () => {
    // Browsers ignore these characters in URLs, so each would still run as javascript:.
    for (const href of [
      "java\tscript:alert(1)",
      "java\nscript:alert(1)",
      "\u0001javascript:alert(1)",
      " \u0000javascript:alert(1)",
      "jav&#x61;script:alert(1)",
      "&#106;avascript:alert(1)",
    ]) {
      const html = sanitizeHtml(`<a href="${href}">x</a>`);
      expect(html, href).toBe("<a>x</a>");
    }
    // Ordinary relative links are untouched.
    expect(sanitizeHtml('<a href="./Foo_bar">x</a>')).toBe('<a href="./Foo_bar">x</a>');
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
