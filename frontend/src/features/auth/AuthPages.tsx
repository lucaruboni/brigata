import { useState, type FormEvent, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { auth } from "../../api/resources";
import type { User } from "../../api/types";
import { ensureCsrf } from "../../api/client";
import { ConnectionBanner } from "../../components/ConnectionBanner";
import { Banner, Button, Spinner, TextField, fieldError, FormError } from "../../components/ui";
import { clearUserData, useAuth } from "../../hooks/auth";

function AuthLayout({
  title,
  children,
  footer,
}: {
  title: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="auth-page">
      <ConnectionBanner />
      <div className="auth-card">
        <p className="brand brand-lg">
          <img src="/favicon.svg" alt="" width={56} height={56} />
          <span>Brigata</span>
        </p>
        <h1 className="page-title">{title}</h1>
        {children}
        {footer && <div className="auth-footer">{footer}</div>}
      </div>
    </div>
  );
}

function safeNext(next: string | null): string {
  return next && next.startsWith("/") && !next.startsWith("//") ? next : "/";
}

export function LoginPage() {
  const { user, setUser } = useAuth();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [trialBusy, setTrialBusy] = useState(false);
  const config = useQuery({
    queryKey: ["auth", "config"],
    queryFn: auth.config,
    retry: false,
    staleTime: 60_000,
  });
  const next = safeNext(params.get("next"));
  if (user) return <Navigate to={next} replace />;

  const enter = async (doLogin: () => Promise<{ user: User }>) => {
    setError(null);
    await ensureCsrf();
    const res = await doLogin();
    // Nessun dato in cache di un account precedente deve restare visibile al nuovo utente.
    clearUserData(qc);
    setUser(res.user);
    navigate(next, { replace: true });
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || trialBusy) return;
    setBusy(true);
    try {
      await enter(() => auth.login(email.trim(), password));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const trial = async () => {
    if (busy || trialBusy) return;
    setTrialBusy(true);
    try {
      await enter(auth.trialLogin);
    } catch (err) {
      setError(err);
    } finally {
      setTrialBusy(false);
    }
  };

  return (
    <AuthLayout
      title="Accedi"
      footer={
        <>
          <p>
            <Link to="/password-dimenticata">Password dimenticata?</Link>
          </p>
          <p>
            Non hai un account? <Link to="/registrati">Registrati</Link>
          </p>
          <p>
            <Link to="/installa">Come installare l'app</Link>
          </p>
        </>
      }
    >
      <form onSubmit={submit} className="stack" noValidate>
        <FormError error={error} known={["email", "password"]} />
        <TextField
          label="Email"
          type="email"
          autoComplete="username"
          inputMode="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={fieldError(error, "email")}
        />
        <TextField
          label="Password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={fieldError(error, "password")}
        />
        <Button type="submit" variant="primary" size="lg" busy={busy}>
          Accedi
        </Button>
      </form>
      {config.data?.trial_login === true && (
        <div className="auth-trial">
          <Button type="button" size="lg" block busy={trialBusy} onClick={trial}>
            Entra con l'account di prova
          </Button>
          <p className="auth-trial-note">
            Senza password, con ricette e dati già caricati. Chi usa questo bottone vede e modifica
            gli stessi dati.
          </p>
        </div>
      )}
    </AuthLayout>
  );
}

export function RegisterPage() {
  const { user, setUser } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [f, setF] = useState({ full_name: "", email: "", password: "" });
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const config = useQuery({
    queryKey: ["auth", "config"],
    queryFn: auth.config,
    retry: false,
    staleTime: 60_000,
  });
  if (user) return <Navigate to="/" replace />;
  if (config.isPending) return <Spinner />;
  // Con la conferma via email la password si sceglie dopo, aprendo il link ricevuto.
  const byEmail = config.data?.registration_email_confirmation === true;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await ensureCsrf();
      const res = await auth.register({
        email: f.email.trim(),
        password: byEmail ? undefined : f.password,
        full_name: f.full_name.trim() || undefined,
      });
      if (!res.user) {
        setSent(true);
        return;
      }
      // Nessun dato in cache di un account precedente deve restare visibile al nuovo utente.
      clearUserData(qc);
      setUser(res.user);
      navigate("/", { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout
      title="Crea il tuo account"
      footer={
        <p>
          Hai già un account? <Link to="/accedi">Accedi</Link>
        </p>
      }
    >
      {sent ? (
        <Banner tone="ok" role="status">
          Se l'indirizzo è valido, ti abbiamo inviato un'email: apri il link per completare la
          registrazione e scegliere la password. Controlla anche la posta indesiderata.
        </Banner>
      ) : (
        <form onSubmit={submit} className="stack" noValidate>
          <FormError error={error} known={["email", "password", "full_name"]} />
          <TextField
            label="Nome e cognome"
            autoComplete="name"
            value={f.full_name}
            onChange={(e) => setF({ ...f, full_name: e.target.value })}
            error={fieldError(error, "full_name")}
          />
          <TextField
            label="Email"
            type="email"
            autoComplete="username"
            inputMode="email"
            required
            value={f.email}
            onChange={(e) => setF({ ...f, email: e.target.value })}
            error={fieldError(error, "email")}
          />
          {!byEmail && (
            <TextField
              label="Password"
              type="password"
              autoComplete="new-password"
              required
              value={f.password}
              onChange={(e) => setF({ ...f, password: e.target.value })}
              error={fieldError(error, "password")}
              hint="Almeno 8 caratteri, non troppo semplice."
            />
          )}
          <Button type="submit" variant="primary" size="lg" busy={busy}>
            Registrati
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}

export function CompleteRegistrationPage() {
  const { user, setUser } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  // Il link dell'email porta il token nel frammento (#): non finisce nei log del server.
  const token = new URLSearchParams(window.location.hash.replace(/^#/, "")).get("token") ?? "";
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const mismatch = pw2 !== "" && pw !== pw2;
  if (user) return <Navigate to="/" replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || mismatch) return;
    setBusy(true);
    setError(null);
    try {
      await ensureCsrf();
      const res = await auth.registerConfirm({ token, password: pw });
      clearUserData(qc);
      setUser(res.user);
      navigate("/", { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout title="Scegli la password">
      {!token ? (
        <Banner tone="warn">
          Il link non è completo. Ripeti la <Link to="/registrati">registrazione</Link>.
        </Banner>
      ) : (
        <form onSubmit={submit} className="stack" noValidate>
          <p>Email confermata. Scegli la password per finire la registrazione.</p>
          <FormError error={error} known={["password"]} />
          <TextField
            label="Password"
            type="password"
            autoComplete="new-password"
            required
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            error={fieldError(error, "password")}
            hint="Almeno 8 caratteri, non troppo semplice."
          />
          <TextField
            label="Ripeti la password"
            type="password"
            autoComplete="new-password"
            required
            value={pw2}
            onChange={(e) => setPw2(e.target.value)}
            error={mismatch ? "Le due password non coincidono." : undefined}
          />
          <Button type="submit" variant="primary" size="lg" busy={busy} disabled={mismatch || !pw}>
            Crea l'account
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await ensureCsrf();
      await auth.passwordReset(email.trim());
      setDone(true);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout
      title="Password dimenticata"
      footer={
        <p>
          <Link to="/accedi">Torna all'accesso</Link>
        </p>
      }
    >
      {done ? (
        <Banner tone="ok" role="status">
          Se l'indirizzo è registrato, riceverai un'email con il link per scegliere una nuova
          password. Controlla anche la posta indesiderata.
        </Banner>
      ) : (
        <form onSubmit={submit} className="stack" noValidate>
          <p>
            Scrivi l'email con cui ti sei registrato: ti mandiamo un link per reimpostare la
            password.
          </p>
          <FormError error={error} known={["email"]} />
          <TextField
            label="Email"
            type="email"
            inputMode="email"
            autoComplete="username"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            error={fieldError(error, "email")}
          />
          <Button type="submit" variant="primary" size="lg" busy={busy}>
            Invia il link
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  // Il link dell'email porta uid e token nel frammento (#): non finiscono nei log del server.
  // Si legge anche la query string, per i link inviati dalle versioni precedenti.
  const fragment = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const uid = fragment.get("uid") ?? params.get("uid") ?? "";
  const token = fragment.get("token") ?? params.get("token") ?? "";
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const mismatch = pw2 !== "" && pw !== pw2;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || mismatch) return;
    setBusy(true);
    setError(null);
    try {
      await ensureCsrf();
      await auth.passwordResetConfirm({ uid, token, new_password: pw });
      setDone(true);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout title="Scegli una nuova password">
      {!uid || !token ? (
        <Banner tone="warn">
          Il link non è completo. Richiedine uno nuovo da{" "}
          <Link to="/password-dimenticata">Password dimenticata</Link>.
        </Banner>
      ) : done ? (
        <Banner tone="ok" role="status">
          Password aggiornata. <Link to="/accedi">Accedi</Link>
        </Banner>
      ) : (
        <form onSubmit={submit} className="stack" noValidate>
          <FormError error={error} known={["new_password"]} />
          <TextField
            label="Nuova password"
            type="password"
            autoComplete="new-password"
            required
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            error={fieldError(error, "new_password")}
          />
          <TextField
            label="Ripeti la nuova password"
            type="password"
            autoComplete="new-password"
            required
            value={pw2}
            onChange={(e) => setPw2(e.target.value)}
            error={mismatch ? "Le due password non coincidono." : undefined}
          />
          <Button type="submit" variant="primary" size="lg" busy={busy} disabled={mismatch || !pw}>
            Salva la password
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
