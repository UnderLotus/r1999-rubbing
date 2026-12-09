# REVERSE: 1999 Box Rubbing

English | [繁體中文](README_tw.md)

Upload screenshots of your Box to automatically recognize owned characters and psychubes, and import them into the Roster or Fleet projects with one click.

## Development

```bash
npm install
npm run dev        # Local dev server
npm run typecheck  # TypeScript check
npm test           # Automated tests (including 5-language screenshots and share-code round-trips)
npm run build      # Rebuild catalog and bundle static site to dist/
```

## Updating Character / Psychube Data

Before running for the first time, create a Python virtual environment (used for Huiji release-order sync):

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements-huiji.txt
```

Afterward, a single command syncs the latest GL / CN / name / release-order / UTTU data, portraits, and psychube assets, and automatically rebuilds the catalog and visual fingerprint packs:

```bash
npm run sync
```
