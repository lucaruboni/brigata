import { describe, expect, it } from "vitest";
import {
  displayNumber,
  isItalianLandline,
  supplierNumber,
  whatsappNumber,
  whatsappUrl,
} from "./whatsapp";

describe("whatsappNumber", () => {
  it.each([
    ["333 1234567", "393331234567"],
    ["333.123.45.67", "393331234567"],
    ["+39 333 1234567", "393331234567"],
    ["0039 333 1234567", "393331234567"],
    ["39 333 1234567", "393331234567"],
    // 391 e 392 sono anche prefissi di cellulare: dieci cifre = manca il prefisso internazionale
    ["391 2345678", "393912345678"],
    ["392 2345678", "393922345678"],
    ["0541 123456", "390541123456"],
    ["0541/123456", "390541123456"],
    ["+378 0549 123456", "3780549123456"],
    ["Marco 333 1234567", "393331234567"],
    ["Marco: +39 333 1234567", "393331234567"],
    // più numeri: si preferisce il cellulare
    ["0541 123456 / 333 1234567", "393331234567"],
    ["333 1234567, 347 7654321", "393331234567"],
  ])("%s → %s", (raw, out) => {
    expect(whatsappNumber(raw)).toBe(out);
  });

  it.each(["", "   ", "chiamare Marco", "12345", "333 12", "9999999999", null, undefined])(
    "%s non è un numero utilizzabile",
    (raw) => {
      expect(whatsappNumber(raw)).toBeNull();
    },
  );

  it("riconosce i fissi e mostra il numero da rileggere", () => {
    expect(isItalianLandline("390541123456")).toBe(true);
    expect(isItalianLandline("393331234567")).toBe(false);
    expect(displayNumber("393331234567")).toBe("+39 333 1234567");
    expect(displayNumber("390541123456")).toBe("+39 0541123456");
    expect(displayNumber("3780549123456")).toBe("+3780549123456");
  });
});

describe("supplierNumber", () => {
  it.each([
    [{ whatsapp: "333 1234567", phone: "0541 123456" }, "393331234567"],
    [{ whatsapp: "", phone: "333 1234567" }, "393331234567"],
    // un fisso nel telefono non basta: si chiede il numero
    [{ whatsapp: "", phone: "0541 123456" }, null],
    // un fisso scritto apposta nel campo WhatsApp sì
    [{ whatsapp: "0541 123456", phone: "" }, "390541123456"],
    [{ whatsapp: "boh", phone: "" }, null],
    [{ phone: "000 0000000" }, null],
  ])("%o → %s", (s, out) => {
    expect(supplierNumber(s)).toBe(out);
  });
});

describe("whatsappUrl", () => {
  it("codifica a capo, accenti ed «&» del testo", () => {
    const url = whatsappUrl("393331234567", "Ordine:\n- 2 kg caffè & tè");
    expect(url).toBe(
      "https://wa.me/393331234567?text=Ordine%3A%0A-%202%20kg%20caff%C3%A8%20%26%20t%C3%A8",
    );
    expect(new URL(url).searchParams.get("text")).toBe("Ordine:\n- 2 kg caffè & tè");
  });
  it("senza numero lascia scegliere il contatto dentro WhatsApp", () => {
    expect(whatsappUrl(null, "ciao")).toBe("https://wa.me/?text=ciao");
  });
});
