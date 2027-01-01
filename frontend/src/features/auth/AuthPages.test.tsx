import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider } from "../../hooks/auth";
import { json } from "../../test/copyFixtures";
import { CompleteRegistrationPage, RegisterPage } from "./AuthPages";

describe("Registrazione", () => {
  const fetchMock = vi.fn();
  let byEmail = false;
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      const path = new URL(url, "http://x").pathname;
      if (path === "/api/auth/me/") return json({ detail: "no" }, 401);
      if (path === "/api/auth/csrf/") return new Response(null, { status: 204 });
      if (path === "/api/auth/config/") return json({ registration_email_confirmation: byEmail });
      if (path === "/api/auth/register/")
        return init?.method === "POST" && byEmail
          ? json({ detail: "ok" }, 202)
          : json({ user: { id: 1, email: "a@example.com", full_name: "", memberships: [] } }, 201);
      return json({}, 404);
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    window.location.hash = "";
  });

  function renderAt(path: string) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={qc}>
        <AuthProvider>
          <MemoryRouter initialEntries={[path]}>
            <Routes>
              <Route path="/registrati" element={<RegisterPage />} />
              <Route path="/completa-registrazione" element={<CompleteRegistrationPage />} />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>,
    );
  }

  it("con la conferma via email non chiede la password e mostra lo stesso messaggio sempre", async () => {
    byEmail = true;
    renderAt("/registrati");
    await userEvent.type(await screen.findByLabelText(/^Email/), "qualcuno@example.com");
    expect(screen.queryByLabelText(/^Password/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Registrati" }));
    expect(
      await screen.findByText(/Se l'indirizzo è valido, ti abbiamo inviato un'email/),
    ).toBeTruthy();
    const post = fetchMock.mock.calls.find(([u]) => String(u).includes("/api/auth/register/"));
    expect(JSON.parse(String(post?.[1]?.body))).not.toHaveProperty("password");
  });

  it("senza conferma via email resta il modulo con la password", async () => {
    byEmail = false;
    renderAt("/registrati");
    expect(await screen.findByLabelText(/^Password/)).toBeTruthy();
  });

  it("la pagina del link chiede la password e invia il token del frammento", async () => {
    window.location.hash = "#token=abc.def";
    fetchMock.mockImplementation(async (url: string) => {
      const path = new URL(url, "http://x").pathname;
      if (path === "/api/auth/register/confirm/")
        return json(
          { user: { id: 2, email: "n@example.com", full_name: "", memberships: [] } },
          201,
        );
      return path === "/api/auth/csrf/"
        ? new Response(null, { status: 204 })
        : json({ detail: "no" }, 401);
    });
    renderAt("/completa-registrazione");
    await userEvent.type(await screen.findByLabelText(/^Password/), "Passw0rd-lunga-123");
    await userEvent.type(screen.getByLabelText(/^Ripeti la password/), "Passw0rd-lunga-123");
    await userEvent.click(screen.getByRole("button", { name: "Crea l'account" }));
    await waitFor(() => {
      const call = fetchMock.mock.calls.find(([u]) => String(u).includes("/register/confirm/"));
      expect(JSON.parse(String(call?.[1]?.body))).toEqual({
        token: "abc.def",
        password: "Passw0rd-lunga-123",
      });
    });
  });

  it("senza token mostra un avviso invece del modulo", async () => {
    renderAt("/completa-registrazione");
    expect(await screen.findByText(/Il link non è completo/)).toBeTruthy();
  });
});
