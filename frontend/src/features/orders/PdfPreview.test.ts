import { describe, expect, it } from "vitest";
import { renderScale } from "./PdfPreview";

// A4 orizzontale in punti PDF
const W = 842;
const H = 595;

describe("anteprima PDF: risoluzione del disegno", () => {
  it("almeno 2× la larghezza mostrata anche su schermi a densità 1", () => {
    expect(W * renderScale(860, W, H, 1)).toBeCloseTo(1720, 0);
  });
  it("segue la densità dello schermo fino a 3×", () => {
    expect(W * renderScale(390, W, H, 3)).toBeCloseTo(1170, 0);
    expect(W * renderScale(390, W, H, 4)).toBeCloseTo(1170, 0);
  });
  it("non supera il limite di pixel per canvas (Safari iOS)", () => {
    const s = renderScale(1720, W, H, 3);
    expect(W * s * H * s).toBeLessThanOrEqual(16_000_001);
  });
});
