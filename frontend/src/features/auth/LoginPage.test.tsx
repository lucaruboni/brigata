import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider } from "../../hooks/auth";
import { json } from "../../test/copyFixtures";
import { LoginPage } from "./AuthPages";

const trialUser = {
  id: 7,
  email: "prova@example.com",
  full_name: "Prova",
  memberships: [],
  personal_structure: null,
};

describe("Accesso di prova", () => {
  const fetchMock = vi.fn();
  let trial = false;
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      const path = new URL(url, "http://x").pathname;
      if (path === "/api/auth/me/") return json({ detail: "no" }, 401);
      if (path === "/api/auth/csrf/") return new Response(null, { status: 204 });
      if (path === "/api/auth/config/")
        return json({ registration_email_confirmation: false, trial_login: trial });
      if (path === "/api/auth/trial-login/" && init?.method === "POST")
        return json({ user: trialUser });
      return json({}, 404);
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  function renderLogin() {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={qc}>
        <AuthProvider>
          <MemoryRouter initialEntries={["/accedi"]}>
            <Routes>
              <Route path="/accedi" element={<LoginPage />} />
              <Route path="/" element={<p>Pagina iniziale</p>} />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>,
    );
  }

  it("senza configurazione sul server il bottone non c'è", async () => {
    trial = false;
    renderLogin();
    await screen.findByRole("button", { name: "Accedi" });
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([u]) => String(u).includes("/api/auth/config/"))).toBe(
        true,
      ),
    );
    expect(screen.queryByRole("button", { name: /account di prova/ })).toBeNull();
  });

  it("con l'accesso di prova configurato entra senza password", async () => {
    trial = true;
    renderLogin();
    await userEvent.click(await screen.findByRole("button", { name: /account di prova/ }));
    expect(await screen.findByText("Pagina iniziale")).toBeTruthy();
    const post = fetchMock.mock.calls.find(([u]) => String(u).includes("/api/auth/trial-login/"));
    expect(post?.[1]?.method).toBe("POST");
  });
});
