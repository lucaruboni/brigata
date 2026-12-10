import { afterEach, describe, expect, it, vi } from "vitest";
import { connection } from "./connection";

function setNavigatorOnline(value: boolean) {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(value);
}

describe("stato della connessione", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    connection.reset();
  });

  it("una richiesta conclusa dopo l'evento «offline» non riporta lo stato a online", () => {
    connection.reset();
    setNavigatorOnline(false);
    window.dispatchEvent(new Event("offline"));
    expect(connection.getSnapshot().online).toBe(false);

    connection.reportRequestOk(); // richiesta partita prima, terminata dopo
    expect(connection.getSnapshot().online).toBe(false);
    expect(connection.getSnapshot().lastRequestFailed).toBe(false);
  });

  it("tornata la rete (evento «online») lo stato torna online", () => {
    setNavigatorOnline(false);
    window.dispatchEvent(new Event("offline"));
    setNavigatorOnline(true);
    window.dispatchEvent(new Event("online"));
    expect(connection.getSnapshot().online).toBe(true);
    connection.reportRequestOk();
    expect(connection.getSnapshot().online).toBe(true);
  });
});
