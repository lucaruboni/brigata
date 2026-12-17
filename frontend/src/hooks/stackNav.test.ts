import { describe, expect, it } from "vitest";
import { depthOf, directionBetween, parentPath, sectionOf, segmentsOf } from "./stackNav";

describe("navigazione a stack", () => {
  it("legge sezione e profondità dopo /s/:sid", () => {
    expect(segmentsOf("/s/3/ordini/12")).toEqual(["ordini", "12"]);
    expect(sectionOf("/s/3/ordini/12")).toBe("ordini");
    expect(depthOf("/s/3/ordini")).toBe(1);
    expect(depthOf("/accedi")).toBe(0);
  });
  it("push entrando in un dettaglio, pop uscendone, nessuna direzione tra schede", () => {
    expect(directionBetween("/s/1/ordini", "/s/1/ordini/5")).toBe("push");
    expect(directionBetween("/s/1/ordini/5", "/s/1/ordini")).toBe("pop");
    expect(directionBetween("/s/1/ordini", "/s/1/ricette")).toBe("none");
    expect(directionBetween("/s/1/ordini/5", "/s/1/ricette/2")).toBe("none");
  });
  it("percorso del livello superiore", () => {
    expect(parentPath("/s/1/ordini/5")).toBe("/s/1/ordini");
    expect(parentPath("/s/1/ricette/nuova/")).toBe("/s/1/ricette");
  });
});
