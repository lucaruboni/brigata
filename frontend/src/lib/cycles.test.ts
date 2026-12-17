import { describe, expect, it } from "vitest";
import { cycleDayFor, formatDayMonth, upcomingDatesForDay } from "./cycles";

const c8 = { start_date: "2026-12-28", length_days: 8 };

describe("giorno del ciclo", () => {
  it("il giorno di partenza è il giorno 1 e il conteggio è 1..N", () => {
    expect(cycleDayFor(c8, "2026-12-28")).toBe(1);
    expect(cycleDayFor(c8, "2027-01-04")).toBe(8);
    expect(cycleDayFor(c8, "2027-01-05")).toBe(1);
  });

  it("attraversa il capodanno senza salti", () => {
    expect(cycleDayFor(c8, "2026-12-31")).toBe(4);
    expect(cycleDayFor(c8, "2027-01-01")).toBe(5);
    expect(cycleDayFor(c8, "2027-01-02")).toBe(6);
  });

  it("funziona anche prima della partenza (modulo positivo)", () => {
    expect(cycleDayFor(c8, "2026-12-27")).toBe(8);
    expect(cycleDayFor(c8, "2026-12-20")).toBe(1);
  });

  it("ciclo settimanale a cavallo d'anno e anno bisestile", () => {
    const w = { start_date: "2023-12-25", length_days: 7 }; // lunedì
    expect(cycleDayFor(w, "2024-01-01")).toBe(1);
    expect(cycleDayFor(w, "2024-03-01")).toBe(cycleDayFor(w, "2024-02-23"));
    expect(cycleDayFor({ start_date: "2024-02-27", length_days: 8 }, "2024-03-06")).toBe(
      ((8 + 8) % 8) + 1,
    );
  });

  it("senza ciclo non c'è giorno", () => {
    expect(cycleDayFor(undefined, "2027-01-01")).toBeNull();
  });
});

describe("date reali di un giorno del ciclo", () => {
  it("elenca le prossime occorrenze attraverso il capodanno", () => {
    expect(upcomingDatesForDay(c8, 1, "2026-12-30", 3)).toEqual([
      "2027-01-05",
      "2027-01-13",
      "2027-01-21",
    ]);
  });
  it("include oggi se è proprio quel giorno", () => {
    expect(upcomingDatesForDay(c8, 3, "2026-12-30", 2)).toEqual(["2026-12-30", "2027-01-07"]);
  });
  it("coerente con cycleDayFor", () => {
    for (let day = 1; day <= 8; day++) {
      for (const d of upcomingDatesForDay(c8, day, "2026-12-29", 4))
        expect(cycleDayFor(c8, d)).toBe(day);
    }
  });
  it("formatta come «gio 17/12»", () => {
    expect(formatDayMonth("2026-12-17")).toBe("gio 17/12");
    expect(formatDayMonth("2027-01-01")).toBe("ven 01/01");
  });
});
