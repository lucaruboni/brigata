import { describe, expect, it } from "vitest";
import { packText, packsText } from "./packs";

const p = (purchase_unit_label: string, pack_size: string | null, pack_unit: string | null) => ({
  purchase_unit_label,
  pack_size,
  pack_unit,
});

describe("confezioni", () => {
  it("sfuso a peso: «13 kg», non «13 × kg da 1 kg»", () => {
    expect(packsText("13.000", p("kg", "1.0000", "kg"))).toBe("13 kg");
    expect(packText(p("Kg", "1", "kg"))).toBe("kg");
    expect(packsText("2", p("litro", "1", "l"))).toBe("2 l");
  });
  it("confezioni con la misura, senza ripeterla se è già nell'etichetta", () => {
    expect(packsText("4", p("cassa", "5.0000", "kg"))).toBe("4 × cassa");
    expect(packText(p("cassa", "5.0000", "kg"))).toBe("cassa da 5 kg");
    expect(packText(p("bustina da 70 g", "70", "g"))).toBe("bustina da 70 g");
    expect(packText(p("latta 2,5kg", "2.5", "kg"))).toBe("latta 2,5kg");
    expect(packText(p("cartone 12,5 kg", "2.5", "kg"))).toBe("cartone 12,5 kg da 2,5 kg");
    expect(packText(p("", null, null))).toBe("confezione");
    expect(packText(p("pz", "1", "pz"))).toBe("pz da 1 pz");
  });
});
