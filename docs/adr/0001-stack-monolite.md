# 0001 — Monolite modulare Django + PostgreSQL + PWA React

**Contesto.** Il prodotto deve funzionare da browser su desktop, tablet e smartphone, avere costi di gestione
bassi, dati relazionali (ricette, ingredienti, ordini) e calcoli decimali affidabili.

**Decisione.**
- Backend **Django 5.2 LTS + Django REST Framework**: autenticazione, CSRF, migrazioni, admin e ORM maturi;
  supporto LTS fino ad aprile 2028. App di dominio separate (`core`, `catalog`, `recipes`, `menus`, `procurement`)
  nello stesso processo.
- **PostgreSQL 17**: transazioni, vincoli, `DISTINCT ON`, tipi decimali esatti.
- Frontend **React + TypeScript + Vite** come **PWA**, servita dallo stesso processo Django (WhiteNoise):
  una sola origine, quindi niente CORS e cookie di sessione semplici.
- **Un'unica immagine Docker** e Docker Compose (app + db + Caddy).

**Alternative scartate.** Microservizi e Kubernetes (complessità senza beneficio a questa scala); app native
(costo di store e manutenzione doppia, vedi `docs/installazione-pwa.md`); backend Node (meno pronto all'uso per
admin, migrazioni e auth; nessun vantaggio concreto); SQLite (concorrenza e backup a caldo meno adatti al multiutente).

**Conseguenze.** Deploy semplice su una VPS da pochi euro al mese. La scalabilità orizzontale non serve a breve;
se servisse, il monolite stateless con sessioni su DB si replica dietro un proxy.
