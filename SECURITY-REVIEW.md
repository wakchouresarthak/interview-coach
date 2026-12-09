# Security review

Review date: 2026-12-09

| # | Severity | File | Lines | Finding | Confidence |
|---|----------|------|-------|---------|------------|
| 1 | ⚪ LOW | `frontend/` | — | PASS — no `api_key`, `gsk_`, or `bearer` matches found. | 10/10 |
| 2 | ⚪ LOW | `.gitignore` | 1 | PASS — `.env` rule ignores `backend/.env`. | 10/10 |
| 3 | ⚪ LOW | `backend/.env.example` | 1 | PASS — API key value is empty; no real key found. | 10/10 |
| 4 | 🟡 MEDIUM | `frontend/app.js` | 4, 74 | FAIL — API base is hard-coded to loopback. A deployed browser will call the visitor's `127.0.0.1`, not the deployed host; it is also cross-origin when served from port 5500. No direct model call was found. | 9/10 |
| 5 | ⚪ LOW | `frontend/app.js` | — | PASS — dynamic user/model text is rendered with `textContent`; no `innerHTML` path found. | 10/10 |
