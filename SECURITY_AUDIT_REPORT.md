# Mandrak (WebMdEditor) Security & Vulnerability Audit Report

**Date:** October 14, 2026  
**Auditor:** Antigravity AI Security Engine  
**Target Application:** Mandrak — Private Local-First Markdown Editor (`WebMdEditor`)  
**Scope:** Client-side source code, markdown parsing & rendering engines, OAuth & authentication handlers, storage providers, third-party dependencies, API proxy endpoints, and deployment security configurations.

---

## Executive Summary

A comprehensive security audit of the Mandrak codebase identified **10 key findings** spanning critical credential leakage, high-severity DOM-based Cross-Site Scripting (XSS), insecure third-party rendering configurations, OAuth CSRF weaknesses, plaintext API key storage, and 34 vulnerable dependency packages (including high-severity advisories in `@tiptap/core`, `prosemirror-view`, and `nanoid`).

| Severity | Count | Status | Key Focus Areas |
|:---|:---:|:---:|:---|
| 🔴 **Critical** | 1 | Actionable | Leaked GitHub OAuth Client Secret in `.env.example` & git history |
| 🟠 **High** | 3 | Actionable | Direct DOM XSS via unescaped URL prompts; Mermaid loose security & raw innerHTML injection; Unpinned CDN script injection |
| 🟡 **Medium** | 4 | Actionable | Missing OAuth state verification (CSRF); Plaintext AI API key storage in sessionStorage; Open CORS on OAuth serverless endpoint; High/Moderate npm package vulnerabilities |
| 🔵 **Low / Info** | 2 | Actionable | Overly permissive CSP CDN origin; Cryptographic modulo bias in `cryptoUtils.ts` |

---

## Vulnerability Findings & Risk Assessment

### 1. 🔴 CRITICAL: Leaked GitHub OAuth Client Secret & Static Encryption Key
* **CWE:** [CWE-798: Use of Hard-coded Credentials](https://cwe.mitre.org/data/definitions/798.html), [CWE-312: Cleartext Storage of Sensitive Information](https://cwe.mitre.org/data/definitions/312.html)
* **Locations:**
  * `.env.example` (Lines 16, 20)
  * Git commit `9ee50986773a042fa92d095dd7c75198daae5a49`
* **Vulnerability Analysis:**
  `.env.example` contains active plaintext credentials:
  ```env
  VITE_ENCRYPTION_KEY="HbrCJ712CUiEALHT32dWuYRgUPGen/Usk8q7r44Bjx4="
  VITE_GITHUB_CLIENT_ID="Ov23libaMYAXngp3kUL2"
  VITE_GITHUB_CLIENT_SECRET="02135fb6f50dfa37613e1533cff49a2dadb5a943"
  ```
  In Vite, all environment variables prefixed with `VITE_` are automatically packaged into the public production JavaScript bundle sent to all clients. Having `VITE_GITHUB_CLIENT_SECRET` in `.env.example` and `.env` exposes the OAuth Client Secret directly to the public web.
* **Impact:**
  * Attackers can impersonate the application on GitHub, steal user authorization codes, or compromise GitHub repositories connected through the OAuth app.
  * The hardcoded encryption key undermines token encryption at rest if developers copy `.env.example` into production.
* **Remediation:**
  1. Immediately revoke and regenerate the Client Secret on GitHub (Developer Settings → OAuth Apps).
  2. Replace sensitive values in `.env.example` with dummy placeholders.
  3. Rename `VITE_GITHUB_CLIENT_SECRET` to `GITHUB_CLIENT_SECRET` (without `VITE_` prefix) so Vite never includes it in client-side bundles.
  4. Use `git-filter-repo` to scrub historical commits if this repository is or will ever be public.

---

### 2. 🟠 HIGH: DOM-Based XSS via Unescaped URL Prompt Insertion
* **CWE:** [CWE-79: Improper Neutralization of Input During Web Page Generation ('Cross-site Scripting')](https://cwe.mitre.org/data/definitions/79.html)
* **Locations:**
  * `src/editor/EditorToolbar.tsx` (Line 79)
  * `src/editor/useEditor.ts` (Line 114)
* **Vulnerability Analysis:**
  When inserting a URL where no text is currently selected (`from === to`), the editor constructs an unescaped HTML string and directly executes `insertContent()`:
  ```typescript
  if (from === to) {
    editor.chain().focus().insertContent(`<a href="${url}">${url}</a>`).run();
  }
  ```
  If an attacker tricks the user into pasting or entering a crafted payload (e.g., `"><img src=x onerror=alert(1)>` or `javascript:...`), the TipTap editor parses this raw HTML string into the active document. Furthermore, `url` is neither passed through `sanitizeURL()` nor HTML-escaped.
* **Impact:**
  Execution of arbitrary client-side JavaScript within the application session, enabling theft of OAuth tokens and session data.
* **Remediation:**
  Validate the URL using `sanitizeURL(url)` and use TipTap's structured node insertion or HTML entity escaping instead of string interpolation:
  ```typescript
  const safeUrl = sanitizeURL(url);
  if (!safeUrl) return;
  editor.chain().focus().insertContent({
    type: 'text',
    text: safeUrl,
    marks: [{ type: 'link', attrs: { href: safeUrl } }],
  }).run();
  ```

---

### 3. 🟠 HIGH: Stored/Rendered DOM XSS in Mermaid Diagram Error Handler & Loose Mode
* **CWE:** [CWE-79: Cross-site Scripting](https://cwe.mitre.org/data/definitions/79.html), [CWE-1188: Insecure Default Initialization of Resource](https://cwe.mitre.org/data/definitions/1188.html)
* **Locations:**
  * `src/preview/lazyEngines.ts` (Lines 60, 131, 135)
* **Vulnerability Analysis:**
  Mermaid is initialized with:
  ```typescript
  window.mermaid.initialize({
    securityLevel: 'loose', // VULNERABLE: allows embedded HTML & executable callbacks
  });
  ```
  Furthermore, inside `renderMermaidDiagrams`, if a diagram fails to parse, the catch block injects raw, unsanitized user diagram text directly into `el.innerHTML`:
  ```typescript
  } catch (err) {
    el.innerHTML = `<div class="mermaid-error">⚠️ Diagram rendering error</div><pre>${code}</pre>`;
  }
  ```
  Because DOMPurify runs before `renderMermaidDiagrams`, an attacker-controlled markdown document with an invalid mermaid block containing an HTML tag (such as `<img src=x onerror=...>`) will fail Mermaid parsing, enter the catch block, and execute immediately via `el.innerHTML`.
* **Impact:**
  Opening an untrusted Markdown document will execute arbitrary JavaScript immediately upon entering Preview or Split View.
* **Remediation:**
  1. Set Mermaid `securityLevel: 'strict'`.
  2. In the error handler, use `textContent` to safely display code without parsing HTML tags:
     ```typescript
     el.innerHTML = '<div class="mermaid-error">⚠️ Diagram rendering error</div><pre></pre>';
     el.querySelector('pre')!.textContent = code;
     ```
  3. Sanitize the output SVG with DOMPurify (`DOMPurify.sanitize(svg, { USE_PROFILES: { svg: true } })`) before setting `el.innerHTML = sanitizedSvg`.

---

### 4. 🟠 HIGH: Unpinned CDN Script Injection Without Subresource Integrity (SRI)
* **CWE:** [CWE-353: Missing Support for Integrity Check](https://cwe.mitre.org/data/definitions/353.html), [CWE-829: Inclusion of Functionality from Untrusted Control Sphere](https://cwe.mitre.org/data/definitions/829.html)
* **Locations:**
  * `src/preview/lazyEngines.ts` (Lines 55, 83-84)
* **Vulnerability Analysis:**
  Mermaid and KaTeX libraries are loaded dynamically from `https://cdn.jsdelivr.net` at runtime using dynamically injected `<script>` tags without `integrity` hashes.
  If jsdelivr or an upstream npm package release is compromised, malicious code will execute in all Mandrak user sessions.
* **Impact:**
  Supply chain compromise / Remote Code Execution in the browser.
* **Remediation:**
  Add `integrity` (SRI) hashes and `crossOrigin="anonymous"` to script loaders, or bundle them as standard lazy chunks (`import('mermaid')`) managed by Vite.

---

### 5. 🟡 MEDIUM: Missing OAuth State Verification (CSRF) in GitHub & Dropbox Flows
* **CWE:** [CWE-352: Cross-Site Request Forgery (CSRF)](https://cwe.mitre.org/data/definitions/352.html)
* **Locations:**
  * `src/storage/GitHubConnectModal.tsx` (Lines 74, 152)
  * `src/storage/GitHubProvider.ts` (Lines 297, 313)
  * `src/storage/DropboxProvider.ts` (Lines 22-23)
  * `src/App.tsx` (Line 227)
* **Vulnerability Analysis:**
  1. **GitHub OAuth Flow:** The authorization URL (`https://github.com/login/oauth/authorize`) does not generate or attach a `state` parameter. The popup callback in `App.tsx` and modal handler exchange the authorization code without verifying state.
  2. **Dropbox OAuth Flow:** Generates state via `Math.random()` (not cryptographically secure) and stores it in `sessionStorage.setItem('dropbox_oauth_state', state)`, but the state is **never validated** on return.
* **Impact:**
  An attacker can induce a victim into authorizing the attacker's repository or cloud storage account, leading to repository hijacking or unauthorized file modification.
* **Remediation:**
  Use the existing `generateSecureState()`, `storeOAuthState()`, and `consumeOAuthState()` helpers from `src/utils/oauthHelpers.ts` across all OAuth providers.

---

### 6. 🟡 MEDIUM: Plaintext AI API Key Storage in SessionStorage
* **CWE:** [CWE-312: Cleartext Storage of Sensitive Information](https://cwe.mitre.org/data/definitions/312.html)
* **Locations:**
  * `src/ai/AIContext.tsx` (Lines 26, 52)
* **Vulnerability Analysis:**
  When `storageMode === 'session'`, the AI config object containing the plaintext API key (OpenAI, Anthropic, Gemini, Groq) is saved into `sessionStorage` in unencrypted JSON:
  ```typescript
  sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(newConfig));
  ```
  Any cross-site script or malicious browser extension running within the same origin can inspect `sessionStorage` and exfiltrate user API keys.
* **Impact:**
  API key theft, leading to quota exhaustion and financial cost.
* **Remediation:**
  Encrypt the `apiKey` field using `encryptToken()` from `src/utils/tokenEncryption.ts` before writing to `sessionStorage`, and decrypt it when reading into memory.

---

### 7. 🟡 MEDIUM: Open CORS & Error Leakage on Netlify OAuth Function
* **CWE:** [CWE-942: Permissive Cross-domain Policy with Untrusted Domains](https://cwe.mitre.org/data/definitions/942.html), [CWE-209: Generation of Error Message Containing Sensitive Information](https://cwe.mitre.org/data/definitions/209.html)
* **Locations:**
  * `netlify/functions/github-oauth.ts` (Lines 67, 84, 88)
* **Vulnerability Analysis:**
  * The serverless function sets `'Access-Control-Allow-Origin': '*'`. Any external website can invoke the OAuth code exchange endpoint.
  * In the catch block: `JSON.stringify({ error: String(err) })` returns raw exception details to the client.
* **Impact:**
  Unauthorized third-party reuse of the proxy function and information disclosure.
* **Remediation:**
  Restrict CORS origin to authorized deployment domains (e.g., `process.env.URL`), and sanitize error messages.

---

### 8. 🟡 MEDIUM: High & Moderate Vulnerabilities in Dependencies (`npm audit`)
* **CWE:** [CWE-1395: Dependency on Vulnerable Third-Party Component](https://cwe.mitre.org/data/definitions/1395.html)
* **Details:**
  * `@tiptap/core` <=3.30.4 (High): `mergeAttributes()` prototype pollution ([GHSA-cp6q-959q-f8rh](https://github.com/advisories/GHSA-cp6q-959q-f8rh)) and ReDoS ([GHSA-j95f-988m-3j2f](https://github.com/advisories/GHSA-j95f-988m-3j2f)).
  * `prosemirror-view` <1.42.3 (High): XSS vulnerability in paste handling ([GHSA-c8x8-7fp4-3x9w](https://github.com/advisories/GHSA-c8x8-7fp4-3x9w)).
  * `nanoid` <3.3.18 (High): Custom generators loop indefinitely ([GHSA-2v37-7h3g-55p8](https://github.com/advisories/GHSA-2v37-7h3g-55p8)).
  * `source-map-js` 1.0.0 - 1.2.1 (High): Event-loop denial of service ([GHSA-68fv-2mgg-jv7q](https://github.com/advisories/GHSA-68fv-2mgg-jv7q)).
  * `dompurify` <=3.4.15 (Moderate): Detached subtree execution & rawtext root XSS ([GHSA-55q2-fjhq-7xh7](https://github.com/advisories/GHSA-55q2-fjhq-7xh7), [GHSA-6688-9rhm-gjv2](https://github.com/advisories/GHSA-6688-9rhm-gjv2)).
  * `markdown-it` <14.3.1 (Moderate): Linkify ReDoS ([GHSA-253c-mchw-3w2r](https://github.com/advisories/GHSA-253c-mchw-3w2r)).
* **Impact:**
  Exploitable XSS or denial-of-service via crafted markdown or clipboard input.
* **Remediation:**
  Execute `npm audit fix` and upgrade `@tiptap/*` packages, `dompurify`, and transitive dependencies to patched versions.

---

### 9. 🔵 LOW: Overly Permissive CSP & Missing Security Headers
* **CWE:** [CWE-1021: Improper Restriction of Rendered UI Layers or Frames](https://cwe.mitre.org/data/definitions/1021.html)
* **Locations:**
  * `index.html` (Line 16)
  * `public/_headers` (Lines 1-7)
* **Vulnerability Analysis:**
  * `script-src` includes the entire domain `https://cdn.jsdelivr.net`. Anyone can publish an npm package and serve executable scripts from jsdelivr, making this a CSP bypass if an injection sink is present.
  * `public/_headers` is missing `Strict-Transport-Security` (HSTS) and `Cross-Origin-Opener-Policy` (COOP).
* **Remediation:**
  * Add `Strict-Transport-Security: max-age=31536000; includeSubDomains; preload`.
  * Add `Cross-Origin-Opener-Policy: same-origin-allow-popups`.
  * Constrain CDN script paths where feasible.

---

### 10. 🔵 LOW: Modulo Bias in Cryptographic Key Generator
* **CWE:** [CWE-338: Use of Cryptographically Weak Pseudo-Random Number Generator](https://cwe.mitre.org/data/definitions/338.html)
* **Locations:**
  * `src/utils/cryptoUtils.ts` (Lines 67, 89-93)
* **Vulnerability Analysis:**
  * In `generateSecureApiKey`, `array[i] % chars.length` introduces modulo bias because 256 is not evenly divisible by 62 (first 8 characters are slightly more probable).
  * In `fallbackRandomString`, `(random1 + random2) / 2` creates a non-uniform triangular distribution rather than a uniform distribution.
* **Remediation:**
  Use rejection sampling to ensure uniform distribution across all character indices.

---

## Action Plan & Remediation Roadmap

```mermaid
graph TD
  A["1. Redact Secrets & Revoke GitHub Client Secret"] --> B["2. Patch DOM XSS in Editor & Toolbar"]
  B --> C["3. Harden Mermaid Preview & Error Handlers"]
  C --> D["4. Implement CSRF OAuth State Verification"]
  D --> E["5. Encrypt AI API Keys in SessionStorage"]
  E --> F["6. Run npm audit fix & Harden Headers"]
```

The fixes detailed above have been prepared for immediate application.
