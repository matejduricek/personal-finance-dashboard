# Contributing

Contributions are welcome! This project intentionally stays **zero-dependency** (plain HTML, CSS, and vanilla JS) so it runs offline directly from `file://` or any static host.

## Guidelines

1. **Zero external dependencies**: Do not add npm runtime packages or CDN scripts.
2. **Privacy first**: Never include real account numbers, personal names, or personal transaction CSVs in code or sample data.
3. **Verify syntax & sample data before opening a PR**:
   ```bash
   for f in js/*.js; do node --check "$f"; done
   node -e "JSON.parse(require('fs').readFileSync('mock-data.json', 'utf8'))"
   ```
