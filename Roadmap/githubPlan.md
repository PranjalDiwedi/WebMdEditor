# GitHub Provider — Remove the REST Proxy (Direct Browser → GitHub)

**Target:** GitHub note content and access tokens travel straight from the browser to `api.github.com`, never through Mandrak's hosting.  
**Pillar:** 3 — Local-First & 100% Private  
**Status:** 📋 Planned (not started)  
**Type:** Privacy fix · No visible UI changes  

---

## 1. Problem

`GitHubProvider.requestGitHub()` ([src/storage/GitHubProvider.ts](../src/storage/GitHubProvider.ts), ~L112) **always tries the proxy first, including in production**:

```ts
// 1. Try local or Netlify proxy (/api/github/rest)
const proxyRes = await fetch(`/api/github/rest${cleanPath}`, options);
...
// 2. Fallback to direct https://api.github.com
return fetch(`https://api.github.com${cleanPath}`, options);
```

`netlify.toml` rewrites that path to GitHub as a **200 proxy**:

```toml
[[redirects]]
  from = "/api/github/rest/*"
  to = "https://api.github.com/:splat"
  status = 200
  force = true
```

So for every GitHub user, the following pass through Netlify's edge under Mandrak's site:

- **Note contents** (read & save)
- **The user's GitHub access token** (`Authorization: Bearer …` header)

Traffic is encrypted in transit and no Mandrak code stores it, but it is decrypted and forwarded by our hosting. That contradicts the promise that *client data never reaches Mandrak's servers*.

### The proxy isn't needed

- GitHub's REST API allows direct requests from browsers.
- The CSP `connect-src` already allows `https://api.github.com` (see `index.html` / `vite.config.ts`).
- The direct path already works today. It's the fallback.
- An unused helper, `getGitHubApiUrl()` (~L59), already sends traffic to the proxy only on `localhost`, but `requestGitHub()` ignores it.

---

## 2. Changes

| # | File | Change |
| :- | :--- | :--- |
| 1 | `src/storage/GitHubProvider.ts` | Make `requestGitHub()` call `https://api.github.com${cleanPath}` directly. Remove the proxy attempt and the unused `getGitHubApiUrl()` export (check for imports first). Update the doc comment. |
| 2 | `netlify.toml` | Remove the `/api/github/rest/*` redirect block. **Keep** `/api/github/oauth/exchange` → `github-oauth` function. |
| 3 | `vite.config.ts` | Remove the dev-only `server.proxy['/api/github/rest']` entry so dev matches prod. **Keep** the `github-oauth-exchange-proxy` plugin. |

### Out of scope: what stays

- **`netlify/functions/github-oauth.ts`**: required. GitHub's token exchange (`github.com/login/oauth/access_token`) needs the client secret, which can't be in the browser. Only a one-time OAuth code and the resulting token pass through it, once at sign-in, with no note content.
- OAuth popup flow, repo picker, branch selector, commit modal: unchanged.

---

## 3. UI Impact

**None visible.** Connect, repo/branch picker, file list, open, save and commit modal all look and behave the same.

Behaviour differences:

| Aspect | Before (proxy) | After (direct) |
| :--- | :--- | :--- |
| Data path | Browser → Netlify edge → GitHub | Browser → GitHub |
| Requests per call | 1 (2 if proxy fails, then fallback) | Always 1 |
| Latency | Extra hop | Slightly faster |
| Unauthenticated rate limit | Shared across Netlify edge IPs | Per user's own IP (authenticated limits are per token either way) |
| DevTools Network tab | `/api/github/rest/...` | `api.github.com/...` |

### Known trade-off

A user on a network that **blocks `api.github.com` but allows Mandrak's domain** (some strict corporate networks) currently gets through via the proxy, and won't after this change. Google Drive, Dropbox and OneDrive already call their APIs directly, so this makes GitHub consistent with the other providers rather than introducing a new limitation.

---

## 4. Verification

1. `npm run build` passes (`tsc -b` + Vite).
2. In the running app, with a real GitHub account or test token:
   - Connect via OAuth popup **and** via pasted token.
   - Repo picker lists repos; branch selector loads branches.
   - File list loads; open a note; edit and save (commit modal → commit lands on GitHub).
   - Create, rename, move and delete a file.
3. DevTools Network tab: **every** GitHub request goes to `api.github.com`, with **none** to `/api/github/rest`.
4. After deploy: `https://<site>/api/github/rest/user` no longer proxies (falls through to the SPA `index.html`).

> Sign-in requires a real GitHub account, so step 2 needs the owner or a supplied test token.

---

## 5. Commit Plan

Ship as its **own commit** (privacy fix), separate from any feature work:

```
fix(github): call GitHub API directly instead of via Netlify proxy

Note contents and access tokens no longer transit Mandrak's hosting.
Removes /api/github/rest proxy from netlify.toml and the Vite dev server.
```
