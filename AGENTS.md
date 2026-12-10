# Repository Guidelines

## Project Structure

- `public/` is the deployable frontend. Start with `public/index.html` and `public/app.js` for the system dashboard. News and file links have their own JavaScript and CSS files. Market and ABC notation code live in `public/crypto/` and `public/abc/`, with piano samples under `public/abc/piano/`.
- `backend/server.py` serves the APIs. Feature modules in `backend/` handle PostgreSQL metrics, market data, news, and file storage, backup, and restore.
- `tests/` contains JavaScript and Python tests. `tools/` holds local preview and PowerShell helpers, `deploy/` holds Debian and nginx setup, and `docs/` holds feature notes and asset attribution.

## Development and Verification

Run these commands from the repository root with Node.js and Python 3.

- `npm run preview:crypto` starts the dashboard at `http://127.0.0.1:4173/` with a local Python backend. Add `-- --remote-data` to use the configured device APIs.
- `npm test` checks the system dashboard, including PostgreSQL display states.
- `npm run test:crypto` checks market and Mimi UI behavior. `npm run test:news` checks the rolling news UI.
- `npm run test:backend` discovers and runs the Python tests.

The frontend is served directly from `public/` and requires no build step. Run `.\tools\deploy.ps1` when deploying to the configured device.

## Coding Style and Tests

Use four spaces and `snake_case` for Python functions and modules. Use `camelCase` for JavaScript and follow the surrounding indentation, typically two spaces in expanded code. Use kebab-case for HTML IDs and CSS classes. Match local formatting and keep style changes scoped to the code you edit.

Name Python tests `test_*.py` and use `unittest`. Name JavaScript checks `test-*.mjs` and use `node:assert/strict`. Wire new standalone JavaScript checks into the relevant npm script. Use mocks for device and external service dependencies. Run the checks that cover your change and exercise UI changes in the local preview.

## Commits and Pull Requests

History is sparse. Follow the descriptive initial commit's imperative style and name the affected feature. In pull requests, summarize behavior changes, list verification commands and results, link related issues when available, and include screenshots for visible changes. Call out any required device setup or deployment steps.
