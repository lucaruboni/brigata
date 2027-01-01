# Hosting: opzioni e costi indicativi

Prezzi letti sulle **pagine ufficiali il 9 dicembre 2026**. I listini cambiano spesso (nel 2026 Hetzner
e OVHcloud li hanno aumentati più volte): verificali prima di acquistare. Nessun servizio è stato acquistato.

Brigata richiede: un container applicativo (Django + PWA statica), PostgreSQL, HTTPS, backup.
Per una o poche strutture il carico è minimo: 1–2 vCPU e 2–4 GB di RAM bastano per app + database
sulla stessa macchina.

## Opzioni confrontate

| Opzione | Cosa comprende | Prezzo dalla pagina ufficiale | Fonte |
|---|---|---|---|
| **Hetzner Cloud CX23** (VPS, UE) | 2 vCPU, 4 GB RAM, 40 GB NVMe, 20 TB traffico, IPv4 incluso | **€ 5,99/mese IVA esclusa**; backup automatici (7 slot) da € 1,098/mese. Il 09/12/2026 la pagina indicava il piano come *currently unavailable* | [hetzner.com/cloud/cost-optimized](https://www.hetzner.com/cloud/cost-optimized/) |
| **Hetzner Cloud CPX02** (alternativa disponibile) | 1 vCPU, 1 GB RAM, 20 GB NVMe | € 5,49/mese IVA esclusa (Helsinki), € 6,49 (Germania). 1 GB è al limite per app + PostgreSQL | [hetzner.com/cloud/regular-performance](https://www.hetzner.com/cloud/regular-performance/) |
| **OVHcloud VPS-1** (VPS, UE) | 2 vCore, 4 GB RAM, 40 GB NVMe, traffico illimitato, backup giornaliero (ultime 24 h) | **da € 3,81/mese + IVA** (€ 4,65 IVA inclusa). ⚠ Letto da una pagina troncata: da riverificare | [ovhcloud.com/it/vps](https://www.ovhcloud.com/it/vps/) |
| **Render** (PaaS, gestito) | Web service 512 MB + Postgres gestito 256 MB | **$7 + $6 = $13/mese** (workspace Hobby gratuito), storage Postgres extra $0,30/GB, IVA non indicata | [render.com/pricing](https://render.com/pricing) |
| **Fly.io** (PaaS) | Macchina shared-cpu-1x 1 GB + Managed Postgres | $6,70 + $4 (piano Developer, che va in pausa dopo 15 minuti di inattività: inadatto alla produzione; il piano Basic costa $38) | [docs.fly.io/about/pricing](https://docs.fly.io/about/pricing) |

## Costi ricorrenti previsti (una struttura)

| Voce | VPS (Hetzner/OVH) | Render |
|---|---|---|
| Calcolo + database | € 4–6/mese | ~$13/mese |
| Backup del provider | € 1–1,10/mese (Hetzner) o incluso (OVH, 24 h) | incluso nel Postgres gestito (verifica la retention del piano) |
| Copia dei backup fuori dal server (es. object storage S3-compatibile) | ~€ 1–5/mese *(non verificato)* | — |
| Dominio `.it`/`.com` | ~€ 10–15/anno *(non verificato, varia per registrar)* | idem |
| Email transazionale (recupero password) | piano gratuito di un provider SMTP, oppure SMTP del dominio *(non verificato)* | idem |
| Certificati HTTPS | gratuiti (Let's Encrypt via Caddy) | inclusi |
| **Totale indicativo** | **~€ 7–12/mese** | **~$15–20/mese** |

Assunzioni: una struttura (o poche), uso di team di cucina, nessuna alta affidabilità multi-zona,
manutenzione (aggiornamenti di sistema, controllo dei backup) a carico di chi gestisce il server.

## Raccomandazione

- **Produzione semplice ed economica**: VPS nell'UE (Hetzner CX23 o OVHcloud VPS-1, secondo disponibilità e
  prezzo del giorno) con `docker-compose.prod.yml` (app + PostgreSQL + Caddy per HTTPS), backup giornaliero
  con `scripts/backup.sh` copiato fuori dal server, test di ripristino mensile con `scripts/verify-restore.sh`.
- **Senza gestire un server**: Render (app + Postgres gestito). Costa circa il doppio ma non richiede
  amministrazione del sistema operativo.
- Fly.io è sconsigliato per la produzione con il Postgres economico perché il piano Developer va in pausa.
- **Staging**: la stessa VPS con un secondo stack compose (`-p brigata-staging`) e un sottodominio, oppure una
  seconda VPS piccola solo quando serve.
