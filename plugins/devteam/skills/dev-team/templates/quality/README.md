# Quality kit (copied into a project by the tech-lead's "quality gates" foundation task)

| File | Goes to | Purpose |
|---|---|---|
| `lighthouserc.json` | repo root | Lighthouse CI budgets: perf ≥ 0.9, a11y ≥ 0.95, SEO ≥ 0.95, best practices ≥ 0.9, page weight |
| `quality.spec.mjs` | `tests/quality/` | Playwright: axe WCAG 2.2 AA (0 violations), visual snapshot per page, console errors |
| `.htmlvalidate.json` | repo root | html-validate rules |
| `quality.yml` | `.github/workflows/` | CI on every PR: install → lint → test → build → serve → quality gates |
| `pull_request_template.md` | `.github/` | PR description: ticket, summary, screenshots, DoD checklist |

## Adapting it to the stack

1. Set `PAGES` (in `quality.spec.mjs`) and `ci.collect.url` (in `lighthouserc.json`) to the project's key URLs.
2. Set the serve command in `quality.yml`:
   - static site: `npx serve -l 8080 dist`
   - WordPress: `wp-env start`, or a docker-compose service
   - Next.js / Vite: `npm run build && npm run preview -- --port 8080`
3. Dev dependencies: `npm i -D @playwright/test @axe-core/playwright @lhci/cli html-validate linkinator`, then `npx playwright install chromium`.
4. Add the scripts:
   - `"quality": "playwright test tests/quality && lhci autorun && html-validate \"dist/**/*.html\" && linkinator http://localhost:8080 --recurse"`
   - Drop the `html-validate` step for server-rendered stacks.
5. Visual baselines: the first run writes them. Commit them only after the design lead approves the build against the mockup.

Record the final thresholds in `docs/05-quality-security-plan.md` and in the DoD section of `docs/tech/frontend.md`.
