# Versioni e rilasci

- Versionamento **SemVer**: `MAJOR.MINOR.PATCH`. In fase `0.x` una MINOR può contenere modifiche incompatibili,
  segnalate nelle note.
- Ogni modifica rilevante aggiunge una riga in `CHANGELOG.md` sotto `[Unreleased]` nella stessa PR.
- Rilascio:
  1. sposta le voci di `[Unreleased]` in una nuova sezione `[X.Y.Z] - AAAA-MM-GG`;
  2. aggiorna la versione in `backend/pyproject.toml`, `frontend/package.json` e `SPECTACULAR_SETTINGS`;
  3. PR, review e CI verde, poi merge su `main`;
  4. `git tag -a vX.Y.Z -m "vX.Y.Z" && git push origin vX.Y.Z`;
  5. il workflow **Release** crea la GitHub Release con note generate dalle PR;
  6. distribuisci con il workflow **Deploy** (prima `staging`, poi `production`).
- Le note devono indicare migrazioni non retrocompatibili e passi manuali (vedi `deployment.md` §4).
