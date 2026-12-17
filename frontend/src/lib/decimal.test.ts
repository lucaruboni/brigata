import { describe, expect, it } from "vitest";
import {
  decimalToInput,
  formatMoney,
  formatNumber,
  formatPercent,
  formatQuantity,
  parseDecimal,
  NOT_AVAILABLE,
  sumDecimals,
} from "./decimal";

describe("parseDecimal", () => {
  it.each([
    ["1,5", "1.5"],
    ["1.5", "1.5"],
    ["  2 ", "2"],
    ["0,25", "0.25"],
    [",5", "0.5"],
    ["1.234,56", "1234.56"],
    ["1,234.56", "1234.56"],
    ["10", "10"],
    ["-3,2", "-3.2"],
    ["5.", "5"],
  ])("%s -> %s", (input, expected) => {
    expect(parseDecimal(input)).toBe(expected);
  });
  it.each(["", "  ", "abc", "1,2,3", "1.2.3", "--1", "1e5", null, undefined])(
    "rifiuta %s",
    (input) => {
      expect(parseDecimal(input as string)).toBeNull();
    },
  );
});

describe("formattazione italiana", () => {
  it("usa la virgola decimale e toglie gli zeri inutili", () => {
    expect(formatNumber("4.400")).toBe("4,4");
    expect(formatNumber("1.9")).toBe("1,9");
    expect(formatNumber(2)).toBe("2");
    expect(formatNumber("0.125")).toBe("0,125");
  });
  it("limita a 3 decimali", () => {
    expect(formatNumber("0.33333")).toBe("0,333");
  });
  it("valori mancanti -> trattino", () => {
    expect(formatNumber(null)).toBe("—");
    expect(formatNumber(undefined)).toBe("—");
  });
  it("quantità con unità", () => {
    expect(formatQuantity("1.900", "l")).toBe("1,9 l");
    expect(formatQuantity(null, "l")).toBe("—");
  });
  it("importi: due decimali con virgola, null = non disponibile (mai 0)", () => {
    expect(formatMoney("3.2")).toBe("€ 3,20");
    expect(formatMoney(null)).toBe(NOT_AVAILABLE);
    expect(formatMoney(undefined)).toBe("non disponibile");
    expect(formatMoney("0")).toBe("€ 0,00");
  });
  it("percentuali", () => {
    expect(formatPercent("12.5")).toBe("12,5%");
  });
  it("da stringa del server a testo del campo", () => {
    expect(decimalToInput("4.400")).toBe("4,4");
    expect(decimalToInput("100")).toBe("100");
    expect(decimalToInput(null)).toBe("");
  });
  it("round trip input -> server", () => {
    expect(parseDecimal(decimalToInput("12.350"))).toBe("12.35");
  });
});

describe("sumDecimals", () => {
  it("segnala i totali incompleti", () => {
    expect(sumDecimals(["1.5", null, "2"])).toEqual({ total: 3.5, complete: false });
    expect(sumDecimals(["1", "2"])).toEqual({ total: 3, complete: true });
  });
});
