# 0003 — Motore di calcolo puro e deterministico

**Decisione.** Il calcolo di porzioni, fabbisogni, scorte e confezioni vive in `apps/procurement/engine/` come
**funzioni pure** su dataclass, con `Decimal` e `now` passato come input. `planning.py` carica i dati dal
database e serializza il risultato. Il piano si ricalcola a ogni richiesta e non è memorizzato: stessi dati,
stesso risultato.

Scelte di dominio (dettagli in `docs/calcolo-fabbisogni.md`):
- tre concetti separati: margine sulle porzioni, resa, arrotondamento a confezioni;
- ripartizione delle stime con il metodo dei resti maggiori, così il totale si conserva;
- **linea temporale per ingrediente** (conteggio → ricezioni → arrivi → fabbisogni in ordine cronologico): la stessa
  scorta non si usa due volte, un arrivo successivo a un servizio non lo copre, le eccedenze di confezione
  passano alle consegne successive;
- consegne assegnate ai giorni del fornitore: l'orizzonte d'acquisto è distinto dalla durata del ciclo.

**Conseguenze.** Il motore si testa in millisecondi senza database (casi A–F, J, K). Ogni risultato porta con sé
le fonti (piatti, servizi, porzioni, resa) per spiegare "perché questa quantità".
