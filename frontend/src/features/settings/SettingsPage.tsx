import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { auth, structures } from "../../api/resources";
import type { Member, PlanningMode, Role, ServiceType, Structure } from "../../api/types";
import { ConfirmDialog } from "../../components/Dialog";
import {
  Banner,
  Button,
  CheckField,
  DecimalField,
  FormError,
  PageHeader,
  QueryState,
  SelectField,
  TextAreaField,
  TextField,
  fieldError,
} from "../../components/ui";
import { ReadOnlyNotice } from "../../components/Layout";
import { errorMessage } from "../../api/client";
import { useAuth, useStructure } from "../../hooks/auth";
import { keys, useSettings } from "../../hooks/queries";
import { useDirtyFlag, useSave, type SaveResult } from "../../hooks/save";
import { formatDateTime } from "../../lib/dates";
import { decimalToInput, parseDecimal } from "../../lib/decimal";
import { ThemeSwitch } from "../../components/ThemeSwitch";
import {
  BUFFET_OPTIONS,
  MODE_HELP,
  MODE_LABEL,
  ROLE_LABEL,
  SERVICE_LABEL,
  SERVICE_TYPES,
} from "../../lib/labels";

export function SettingsPage() {
  const { sid, canWrite, isAdmin, structure } = useStructure();
  const settings = useSettings(sid);
  if (structure.kind === "personale") return <PersonalSettings sid={sid} />;
  return (
    <div className="page">
      <PageHeader title="Impostazioni" />
      <ReadOnlyNotice />
      <div className="settings-grid">
        <div className="stack">
          <QueryState query={settings}>
            {settings.data && (
              <StructureForm
                key={settings.data.row_version}
                sid={sid}
                s={settings.data}
                canEdit={isAdmin || canWrite}
              />
            )}
          </QueryState>
          <Events sid={sid} />
        </div>
        <div className="stack">
          <section className="card stack">
            <h2>Aspetto</h2>
            <p className="muted">
              Automatico segue il tema del telefono o del tablet. Il scuro riposa gli occhi con poca
              luce; il chiaro è più leggibile sotto luci forti.
            </p>
            <ThemeSwitch />
          </section>
          <Members sid={sid} isAdmin={isAdmin} />
          <PasswordChange />
          <section className="card stack">
            <h2>Dati e app</h2>
            {isAdmin ? (
              <p>
                <a
                  className="btn btn-secondary"
                  href={structures.exportUrl(sid)}
                  download={`brigata-struttura-${sid}.json`}
                >
                  Esporta tutti i dati (JSON)
                </a>
              </p>
            ) : (
              <p className="muted">L'esportazione dei dati è riservata agli amministratori.</p>
            )}
            <p>
              <Link to="/installa">Come installare l'app sul telefono o sul tablet</Link>
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}

export function StructureForm({
  sid,
  s,
  canEdit,
}: {
  sid: number;
  s: Structure;
  canEdit: boolean;
}) {
  const { save } = useSave();
  const qc = useQueryClient();
  const init = {
    name: s.name,
    tz: s.timezone,
    svc: s.services,
    covers: Object.fromEntries(
      Object.entries(s.usual_covers ?? {}).map(([k, v]) => [k, String(v)]),
    ) as Record<string, string>,
    margin: decimalToInput(s.default_margin_percent),
    mode: s.default_planning_mode,
    known: s.covers_known_when,
    choose: s.guests_choose_in_advance,
    conf: s.quantities_confirmed_when,
    menuTitle: s.menu_title ?? "",
    menuAlt: s.menu_alternatives_title ?? "",
    menuFooter: s.menu_footer ?? "",
    buffet: {
      buffet_min_display: !!s.buffet_min_display,
      buffet_learn_leftovers: !!s.buffet_learn_leftovers,
      buffet_trays: !!s.buffet_trays,
      buffet_grams_per_head: !!s.buffet_grams_per_head,
    },
  };
  const [f, setF] = useState(init);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const dirty = JSON.stringify(f) !== JSON.stringify(init);
  useDirtyFlag("settings", dirty);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const submit = async () => {
    setBusy(true);
    setError(null);
    const usual: Partial<Record<ServiceType, number>> = {};
    for (const k of f.svc)
      if (/^\d+$/.test((f.covers[k] ?? "").trim())) usual[k] = Number(f.covers[k]);
    const settle = (r: SaveResult<unknown>) => {
      setBusy(false);
      if (r.ok) {
        void qc.invalidateQueries({ queryKey: keys.settings(sid) });
        void qc.invalidateQueries({ queryKey: ["me"] });
      } else setError(r.error);
    };
    settle(
      await save(
        () =>
          structures.updateSettings(sid, {
            name: f.name.trim(),
            timezone: f.tz,
            services: f.svc,
            usual_covers: usual,
            default_margin_percent: parseDecimal(f.margin) ?? "0",
            default_planning_mode: f.mode,
            covers_known_when: f.known,
            guests_choose_in_advance: f.choose,
            quantities_confirmed_when: f.conf,
            menu_title: f.menuTitle.trim(),
            menu_alternatives_title: f.menuAlt.trim(),
            menu_footer: f.menuFooter,
            ...f.buffet,
            row_version: s.row_version,
          }),
        settle,
      ),
    );
  };
  return (
    <form
      className="card stack"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <h2>Dati della struttura</h2>
      <FormError
        error={error}
        known={[
          "name",
          "timezone",
          "services",
          "usual_covers",
          "default_margin_percent",
          "default_planning_mode",
          "covers_known_when",
          "guests_choose_in_advance",
          "quantities_confirmed_when",
          "menu_title",
          "menu_alternatives_title",
          "menu_footer",
          ...BUFFET_OPTIONS.map((o) => o.key),
        ]}
      />
      <TextField
        label="Nome"
        required
        value={f.name}
        disabled={!canEdit}
        onChange={(e) => set("name", e.target.value)}
        error={fieldError(error, "name")}
      />
      <TextField
        label="Fuso orario"
        value={f.tz}
        disabled={!canEdit}
        onChange={(e) => set("tz", e.target.value)}
        error={fieldError(error, "timezone")}
      />
      <fieldset className="fieldset">
        <legend>Servizi e coperti abituali</legend>
        {SERVICE_TYPES.map((t) => (
          <div key={t} className="service-row">
            <label className="check">
              <input
                type="checkbox"
                checked={f.svc.includes(t)}
                disabled={!canEdit}
                onChange={() =>
                  set(
                    "svc",
                    f.svc.includes(t)
                      ? f.svc.filter((x) => x !== t)
                      : SERVICE_TYPES.filter((x) => x === t || f.svc.includes(x)),
                  )
                }
              />
              <span>{SERVICE_LABEL[t]}</span>
            </label>
            {f.svc.includes(t) && (
              <DecimalField
                integer
                label={`Coperti abituali: ${SERVICE_LABEL[t]}`}
                value={f.covers[t] ?? ""}
                disabled={!canEdit}
                onChange={(v) => set("covers", { ...f.covers, [t]: v })}
                className="cell-field"
              />
            )}
          </div>
        ))}
      </fieldset>
      <div className="grid-2">
        <DecimalField
          label="Margine prudenziale predefinito"
          unit="%"
          value={f.margin}
          disabled={!canEdit}
          onChange={(v) => set("margin", v)}
          error={fieldError(error, "default_margin_percent")}
        />
        <SelectField
          label="Modalità predefinita"
          value={f.mode}
          disabled={!canEdit}
          onChange={(e) => set("mode", e.target.value as PlanningMode)}
          hint={MODE_HELP[f.mode]}
        >
          {(Object.keys(MODE_LABEL) as PlanningMode[]).map((m) => (
            <option key={m} value={m}>
              {MODE_LABEL[m]}
            </option>
          ))}
        </SelectField>
      </div>
      <fieldset className="fieldset" aria-label="Buffet">
        <legend>Buffet</legend>
        <p className="field-hint">
          Funzioni in più per i piatti a buffet: ognuna si accende solo se ti serve, altrimenti i
          campi restano nascosti.
        </p>
        {BUFFET_OPTIONS.map((o) => (
          <CheckField
            key={o.key}
            label={o.label}
            hint={o.hint}
            checked={f.buffet[o.key]}
            disabled={!canEdit}
            onChange={(v) => set("buffet", { ...f.buffet, [o.key]: v })}
          />
        ))}
      </fieldset>
      <fieldset className="fieldset" aria-label="Menu stampato">
        <legend>Menu stampato</legend>
        <p className="field-hint">
          Testi del menu del giorno da consegnare agli ospiti. Se lasci vuoto un titolo si usano
          quelli predefiniti.
        </p>
        <TextField
          label="Titolo del menu"
          value={f.menuTitle}
          maxLength={80}
          placeholder="Menu del giorno"
          disabled={!canEdit}
          onChange={(e) => set("menuTitle", e.target.value)}
          error={fieldError(error, "menu_title")}
        />
        <TextField
          label="Titolo delle alternative"
          value={f.menuAlt}
          maxLength={80}
          placeholder="Alternative"
          disabled={!canEdit}
          onChange={(e) => set("menuAlt", e.target.value)}
          error={fieldError(error, "menu_alternatives_title")}
        />
        <TextAreaField
          label="Note a piè di pagina"
          value={f.menuFooter}
          maxLength={1000}
          rows={3}
          disabled={!canEdit}
          onChange={(e) => set("menuFooter", e.target.value)}
          error={fieldError(error, "menu_footer")}
          hint="Una riga per ogni rigo stampato (es. coperto, informazioni per gli ospiti)."
        />
      </fieldset>
      <TextField
        label="Quando si conoscono i coperti"
        value={f.known}
        disabled={!canEdit}
        onChange={(e) => set("known", e.target.value)}
      />
      <SelectField
        label="Gli ospiti scelgono in anticipo?"
        value={f.choose}
        disabled={!canEdit}
        onChange={(e) => set("choose", e.target.value)}
      >
        <option value="">Non indicato</option>
        <option value="si">Sì</option>
        <option value="no">No</option>
        <option value="in_parte">In parte</option>
      </SelectField>
      <TextField
        label="Quando si confermano le quantità"
        value={f.conf}
        disabled={!canEdit}
        onChange={(e) => set("conf", e.target.value)}
      />
      {canEdit && (
        <div className="row">
          <Button type="submit" variant="primary" busy={busy} disabled={!dirty || !f.name.trim()}>
            Salva impostazioni
          </Button>
        </div>
      )}
    </form>
  );
}

function Members({ sid, isAdmin }: { sid: number; isAdmin: boolean }) {
  const { user } = useAuth();
  const { save } = useSave();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: keys.members(sid), queryFn: () => structures.members(sid) });
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("operatore");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<Member | null>(null);
  const reload = () => void qc.invalidateQueries({ queryKey: keys.members(sid) });
  const add = async () => {
    setBusy(true);
    setError(null);
    const r = await save(() => structures.addMember(sid, { email: email.trim(), role }));
    setBusy(false);
    if (r.ok) {
      setEmail("");
      reload();
    } else setError(r.error);
  };
  const change = async (m: Member, r2: Role) => {
    setError(null);
    const r = await save(() => structures.updateMember(sid, m.id, { role: r2 }));
    if (r.ok) reload();
    else setError(r.error);
  };
  const remove = async () => {
    if (!removing) return;
    const r = await save(() => structures.removeMember(sid, removing.id));
    setRemoving(null);
    if (r.ok) reload();
    else setError(r.error);
  };
  return (
    <section className="card stack">
      <h2>Membri e ruoli</h2>
      <p className="muted">
        Amministratore: tutto. Chef: menu, ricette, ordini. Operatore: consulta e aggiorna coperti,
        porzioni confermate, scorte e ricezioni.
      </p>
      <QueryState query={q}>
        <ul className="plain-list">
          {q.data?.map((m) => (
            <li key={m.id} className="row between">
              <span className="break-anywhere">
                {m.full_name ? `${m.full_name} · ` : ""}
                {m.email}
                {m.email === user?.email ? " (tu)" : ""}
              </span>
              {isAdmin ? (
                <span className="row">
                  <SelectField
                    label={`Ruolo di ${m.email}`}
                    value={m.role}
                    onChange={(e) => void change(m, e.target.value as Role)}
                    className="cell-field"
                  >
                    {(Object.keys(ROLE_LABEL) as Role[]).map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LABEL[r]}
                      </option>
                    ))}
                  </SelectField>
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => setRemoving(m)}
                    aria-label={`Rimuovi ${m.email}`}
                  >
                    Rimuovi
                  </Button>
                </span>
              ) : (
                <span>{ROLE_LABEL[m.role]}</span>
              )}
            </li>
          ))}
        </ul>
      </QueryState>
      {error != null && (
        <Banner tone="err" role="alert">
          {errorMessage(error)}
        </Banner>
      )}
      {isAdmin && (
        <form
          className="row end"
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <TextField
            label="Email di un utente già registrato"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            error={fieldError(error, "email")}
          />
          <SelectField label="Ruolo" value={role} onChange={(e) => setRole(e.target.value as Role)}>
            {(Object.keys(ROLE_LABEL) as Role[]).map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </SelectField>
          <Button type="submit" variant="primary" busy={busy} disabled={!email.trim()}>
            Aggiungi
          </Button>
        </form>
      )}
      {removing && (
        <ConfirmDialog
          title="Rimuovere il membro?"
          confirmLabel="Rimuovi"
          danger
          onConfirm={() => void remove()}
          onClose={() => setRemoving(null)}
        >
          {removing.email} non potrà più accedere ai dati di questa struttura. Non si può rimuovere
          l'ultimo amministratore.
        </ConfirmDialog>
      )}
    </section>
  );
}

function PasswordChange() {
  const [o, setO] = useState("");
  const [n, setN] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState(false);
  const submit = async () => {
    setBusy(true);
    setError(null);
    setDone(false);
    try {
      await auth.passwordChange({ old_password: o, new_password: n });
      setDone(true);
      setO("");
      setN("");
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="card stack"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <h2>Cambia la tua password</h2>
      <FormError error={error} known={["old_password", "new_password"]} />
      {done && (
        <Banner tone="ok" role="status">
          Password aggiornata.
        </Banner>
      )}
      <TextField
        label="Password attuale"
        type="password"
        autoComplete="current-password"
        value={o}
        onChange={(e) => setO(e.target.value)}
        error={fieldError(error, "old_password")}
      />
      <TextField
        label="Nuova password"
        type="password"
        autoComplete="new-password"
        value={n}
        onChange={(e) => setN(e.target.value)}
        error={fieldError(error, "new_password")}
      />
      <div className="row">
        <Button type="submit" busy={busy} disabled={!o || !n}>
          Cambia password
        </Button>
      </div>
    </form>
  );
}

function Events({ sid }: { sid: number }) {
  const q = useQuery({
    queryKey: [...keys.settings(sid), "events"],
    queryFn: () => structures.events(sid),
  });
  return (
    <section className="card stack" aria-label="Ultime modifiche">
      <h2>Ultime modifiche</h2>
      <p className="muted">Chi ha cambiato cosa, dalla più recente.</p>
      <QueryState query={q}>
        {q.data?.length === 0 ? (
          <p className="muted">Nessuna modifica registrata.</p>
        ) : (
          <div className="table-wrap">
            <table className="table event-list">
              <thead>
                <tr>
                  <th>Quando</th>
                  <th>Utente</th>
                  <th>Cosa</th>
                </tr>
              </thead>
              <tbody>
                {q.data?.slice(0, 30).map((e) => (
                  <tr key={e.id}>
                    <td>{formatDateTime(e.created_at)}</td>
                    <td>{e.user_email || "—"}</td>
                    <td>{e.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </QueryState>
    </section>
  );
}

/** Impostazioni del ricettario personale: solo il nome, l'aspetto, la password e l'esportazione. */
function PersonalSettings({ sid }: { sid: number }) {
  const settings = useSettings(sid);
  const { save } = useSave();
  const qc = useQueryClient();
  const [name, setName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const current = settings.data;
  const value = name ?? current?.name ?? "";
  useDirtyFlag("settings", name !== null && name !== current?.name);
  const submit = async () => {
    if (!current) return;
    setBusy(true);
    setError(null);
    const r = await save(() =>
      structures.updateSettings(sid, { name: value.trim(), row_version: current.row_version }),
    );
    setBusy(false);
    if (r.ok) {
      setName(null);
      void qc.invalidateQueries({ queryKey: keys.settings(sid) });
      void qc.invalidateQueries({ queryKey: ["me"] });
    } else setError(r.error);
  };
  return (
    <div className="page">
      <PageHeader title="Impostazioni" />
      <div className="settings-grid">
        <div className="stack">
          <QueryState query={settings}>
            <form
              className="card stack"
              onSubmit={(e) => {
                e.preventDefault();
                void submit();
              }}
            >
              <h2>Il mio ricettario</h2>
              <FormError error={error} known={["name"]} />
              <TextField
                label="Nome"
                required
                value={value}
                onChange={(e) => setName(e.target.value)}
                error={fieldError(error, "name")}
              />
              <p className="muted">
                Il ricettario è solo tuo: non si possono invitare altre persone. Per portare ricette
                e menu in un albergo usa «Porta in un albergo» da Ricette.
              </p>
              <div className="row">
                <Button
                  type="submit"
                  variant="primary"
                  busy={busy}
                  disabled={!value.trim() || value.trim() === current?.name}
                >
                  Salva
                </Button>
              </div>
            </form>
          </QueryState>
        </div>
        <div className="stack">
          <section className="card stack">
            <h2>Aspetto</h2>
            <ThemeSwitch />
          </section>
          <PasswordChange />
          <section className="card stack">
            <h2>Dati</h2>
            <p>
              <a
                className="btn btn-secondary"
                href={structures.exportUrl(sid)}
                download={`brigata-ricettario-${sid}.json`}
              >
                Esporta tutti i dati (JSON)
              </a>
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
