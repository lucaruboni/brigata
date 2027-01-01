import { describe, expect, it } from "vitest";
import { pick, plural, pluralWord } from "./plural";

describe("pluralizzazione italiana", () => {
  it("1 è singolare, 0 e gli altri numeri sono plurali", () => {
    expect(plural(1, "piatto", "piatti")).toBe("1 piatto");
    expect(plural(0, "piatto", "piatti")).toBe("0 piatti");
    expect(plural(2, "piatto", "piatti")).toBe("2 piatti");
    expect(plural(1, "ingrediente", "ingredienti")).toBe("1 ingrediente");
    expect(plural(12, "giorno", "giorni")).toBe("12 giorni");
  });
  it("pluralWord e pick accordano anche verbi e aggettivi", () => {
    expect(pluralWord(1, "riga", "righe")).toBe("riga");
    expect(pluralWord(3, "riga", "righe")).toBe("righe");
    expect(`1 ingrediente ${pick(1, "non è ordinabile", "non sono ordinabili")}`).toBe(
      "1 ingrediente non è ordinabile",
    );
    expect(`2 ingredienti ${pick(2, "non è ordinabile", "non sono ordinabili")}`).toBe(
      "2 ingredienti non sono ordinabili",
    );
  });
});
