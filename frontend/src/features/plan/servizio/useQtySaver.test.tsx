import { describe, expect, it } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useQtySaver } from "../../orders/QtyStepper";

describe("useQtySaver: errore e valore già sul server", () => {
  it("un «Riprova» fatto da fuori (il server ha già il valore scritto) toglie l'errore di prima", async () => {
    const { result, rerender } = renderHook(
      ({ server }: { server: string | null }) =>
        useQtySaver({
          serverValue: server,
          step: 1,
          save: async () => ({ ok: false as const, error: new Error("Rete assente") }),
          onSettled: () => undefined,
          debounceMs: 0,
        }),
      { initialProps: { server: "55" } },
    );
    act(() => result.current.bump(1));
    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.text).toBe("56");
    // il server ora ha 56 (salvato dal «Riprova» della barra in alto): niente più «Non salvato»
    rerender({ server: "56" });
    await waitFor(() => expect(result.current.error).toBeNull());
    expect(result.current.text).toBe("56");
    expect(result.current.dirty).toBe(false);
  });

  it("l'errore resta se il server ha ancora un altro valore", async () => {
    const { result, rerender } = renderHook(
      ({ server }: { server: string | null }) =>
        useQtySaver({
          serverValue: server,
          step: 1,
          save: async () => ({ ok: false as const, error: new Error("Rete assente") }),
          onSettled: () => undefined,
          debounceMs: 0,
        }),
      { initialProps: { server: "55" } },
    );
    act(() => result.current.bump(1));
    await waitFor(() => expect(result.current.error).not.toBeNull());
    rerender({ server: "60" });
    expect(result.current.error).not.toBeNull();
    expect(result.current.text).toBe("56");
  });
});
