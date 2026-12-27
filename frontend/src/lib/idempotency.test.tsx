import { describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { ApiError } from "../api/client";
import { uuid, useIdempotentAction } from "./idempotency";

describe("uuid", () => {
  it("genera UUID v4 diversi", () => {
    const a = uuid();
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(uuid()).not.toBe(a);
  });
});

describe("useIdempotentAction", () => {
  it("riusa la stessa Idempotency-Key nei retry dopo errore di rete e la rigenera dopo il successo", async () => {
    const keys: string[] = [];
    let attempt = 0;
    const { result } = renderHook(() =>
      useIdempotentAction(async (key) => {
        keys.push(key);
        attempt += 1;
        if (attempt <= 2) throw new ApiError({ kind: "network", status: 0, detail: "rete" });
        return { ok: true };
      }),
    );
    await act(async () => void (await result.current.run()));
    await act(async () => void (await result.current.run()));
    const third = await act(async () => result.current.run());
    expect(third.ok).toBe(true);
    expect(keys).toHaveLength(3);
    expect(new Set(keys).size).toBe(1);
    // nuovo intento dopo il successo -> nuova chiave
    await act(async () => void (await result.current.run()));
    expect(keys[3]).not.toBe(keys[0]);
  });

  it("con un contenuto diverso la chiave è nuova: il server non deve ripetere la risposta di prima", async () => {
    const keys: string[] = [];
    const { result } = renderHook(() =>
      useIdempotentAction(async (key) => {
        keys.push(key);
        throw new ApiError({ kind: "network", status: 0, detail: "rete" });
      }),
    );
    for (const intent of ["A", "A", "B"])
      await act(async () => void (await result.current.run(intent)));
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it("riusa la chiave anche dopo un errore 500 (esito incerto)", async () => {
    const keys: string[] = [];
    const { result } = renderHook(() =>
      useIdempotentAction(async (key) => {
        keys.push(key);
        throw new ApiError({ kind: "server", status: 500, detail: "x" });
      }),
    );
    await act(async () => void (await result.current.run()));
    await act(async () => void (await result.current.run()));
    expect(keys[0]).toBe(keys[1]);
  });

  it("rigenera la chiave dopo un errore definitivo 400 (nulla è stato creato)", async () => {
    const keys: string[] = [];
    const { result } = renderHook(() =>
      useIdempotentAction(async (key) => {
        keys.push(key);
        throw new ApiError({ kind: "validation", status: 400, detail: "x" });
      }),
    );
    await act(async () => void (await result.current.run()));
    await act(async () => void (await result.current.run()));
    expect(keys[0]).not.toBe(keys[1]);
  });

  it("ignora il doppio clic mentre è in corso", async () => {
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { result } = renderHook(() =>
      useIdempotentAction(async () => {
        calls += 1;
        await gate;
        return 1;
      }),
    );
    let p1!: Promise<unknown>;
    let p2!: Promise<unknown>;
    act(() => {
      p1 = result.current.run();
      p2 = result.current.run();
    });
    expect(result.current.busy).toBe(true);
    await act(async () => {
      release();
      await Promise.all([p1, p2]);
    });
    expect(calls).toBe(1);
    expect(result.current.busy).toBe(false);
  });
});
