import { describe, expect, it } from "vitest";
import { htmlToText, sanitizeHtml, textToHtml } from "./sanitizeHtml";

describe("sanitizeHtml", () => {
  it("lascia passare solo i tag ammessi", () => {
    const html =
      "<h3>Impasto</h3><p>Mescola <strong>bene</strong>, <em>poi</em> <u>riposo</u>.</p>" +
      "<ul><li>uno</li><li>due</li></ul><ol><li>tre</li></ol>";
    expect(sanitizeHtml(html)).toBe(html);
  });

  it("toglie script, stile, attributi ed eventi", () => {
    const out = sanitizeHtml(
      '<p onclick="x()" style="color:red" class="a">Ciao<script>alert(1)</script></p>' +
        '<img src=x onerror="alert(1)"><iframe src="//evil"></iframe><style>p{}</style>' +
        '<a href="javascript:alert(1)">link</a>',
    );
    expect(out).toBe("<p>Ciao</p><p>link</p>");
    expect(out).not.toMatch(/script|onclick|onerror|javascript|style|href/i);
  });

  it("converte b/i, div e titoli negli equivalenti ammessi", () => {
    expect(sanitizeHtml("<div>Uno<br>due</div><h1>Titolo</h1><b>g</b> <i>c</i>")).toBe(
      "<p>Uno<br>due</p><h3>Titolo</h3><p><strong>g</strong> <em>c</em></p>",
    );
  });

  it("pulisce l'HTML incollato da Word (span con stile, classi, p vuoti)", () => {
    const word =
      '<!--StartFragment--><p class="MsoNormal" style="margin:0cm"><span style="font-weight:bold;font-size:12pt">' +
      'Burro</span><span style="font-style:italic"> a pomata</span><o:p></o:p></p><p class="MsoNormal"><span>&nbsp;</span></p>' +
      '<p class="MsoListParagraph"><span style="text-decoration:underline">Cuocere</span></p><!--EndFragment-->';
    expect(sanitizeHtml(word)).toBe(
      "<p><strong>Burro</strong><em> a pomata</em></p><p><u>Cuocere</u></p>",
    );
  });

  it("appiattisce gli elenchi annidati e ignora i div dentro ai li", () => {
    expect(sanitizeHtml("<ul><li>a<ul><li>b</li></ul></li><li><div>c</div></li></ul>")).toBe(
      "<ul><li>a</li><li>b</li><li>c</li></ul>",
    );
  });

  it("racchiude il testo sciolto in un paragrafo ed esegue l'escape", () => {
    expect(sanitizeHtml("a &lt; b &amp; c")).toBe("<p>a &lt; b &amp; c</p>");
    expect(sanitizeHtml("<p>&lt;script&gt;x&lt;/script&gt;</p>")).toBe(
      "<p>&lt;script&gt;x&lt;/script&gt;</p>",
    );
  });

  it("vuoto e solo spazi danno stringa vuota; è idempotente", () => {
    expect(sanitizeHtml("")).toBe("");
    expect(sanitizeHtml(null)).toBe("");
    expect(sanitizeHtml("<p> </p><p><br></p><strong></strong>")).toBe("");
    const once = sanitizeHtml("<div><b>x</b><ul><li>y</li></ul></div>");
    expect(sanitizeHtml(once)).toBe(once);
  });

  it("limita la lunghezza senza lasciare tag a metà", () => {
    const out = sanitizeHtml(`<p>${"a".repeat(60_000)}</p>`);
    expect(out.length).toBeLessThanOrEqual(50_000);
    expect(out.startsWith("<p>")).toBe(true);
    expect(out.endsWith("</p>")).toBe(true);
  });

  it("htmlToText e textToHtml", () => {
    expect(htmlToText("<p>Uno <strong>due</strong></p><ul><li>tre</li></ul>")).toBe("Uno due tre");
    expect(textToHtml("Prima & dopo\nriga\n\nSecondo")).toBe(
      "<p>Prima &amp; dopo<br>riga</p><p>Secondo</p>",
    );
  });
});
