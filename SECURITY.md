# Security

Drift is experimental browser software. Public source availability is not a security certification. Avoid relying on it for sensitive browsing until its browser isolation, extension compatibility and update process have received independent review.

Report vulnerabilities privately through [GitHub's vulnerability reporting page](https://github.com/wilymanhoward/drift-browser/security/advisories/new). Do not put credentials, browsing databases, cookies, private URLs or exploitable details in a public issue.

Use the latest source and a supported Electron runtime. Extension code can access sites according to its permissions; only install extensions you trust. Existing downloaded installers are not automatically rebuilt when dependencies change in this repository.

## Passwords on Windows

Drift encrypts saved login records using [Electron safeStorage](https://www.electronjs.org/docs/latest/api/safe-storage), backed by Windows DPAPI. The vault can be opened under the same Windows account without a separate password. It cannot protect against malicious software running as that user or a compromised sign-in site. Windows Hello is an optional check before autofill. It does not change the underlying Windows account encryption.

Enable **Require Windows Hello for autofill** in **Settings → Passwords**. It defaults to off. Windows handles the PIN or biometric through its [desktop verification prompt](https://learn.microsoft.com/en-us/windows/win32/api/userconsentverifierinterop/nf-userconsentverifierinterop-iuserconsentverifierinterop-requestverificationforwindowasync). Drift requires a fresh verification to change the setting and for each saved login you select while it is on. Cancellation or unavailable verification blocks autofill. Restore Windows Hello in Windows sign-in options if necessary. Older Drift versions cannot open a Hello-enabled vault. Turn the option off with verification before downgrading.

The password manager keeps usernames and origins in memory while running. It decrypts the login array temporarily to load, fill, compare or edit entries. JavaScript cannot guarantee immediate erasure of temporary values. If storage is unavailable or the vault cannot be read, saving is disabled. Existing site exclusions are encrypted on the next vault edit. Earlier Drift versions may ignore those encrypted exclusions.

Private windows cannot manage, save or fill regular passwords. Sign-in pages must use HTTPS or local development addresses. Only the active tab can request a saved login, and the picker requires user selection.

## Windows releases

The default build is unsigned. Keep it current manually. The updater requires a publisher in the packaged configuration and the expected Drift GitHub feed. A release checksum alone does not identify the publisher.

Run `npm run test:packaged -- <path-to-Drift.exe>` against a packaged build to check six Electron security fuses, startup and profile restart. Before distribution, sign the app, all three Rust helpers, the native window move module and installers, configure the publisher, set `DRIFT_SIGNER_SHA256` to the independently verified certificate fingerprint, and run `npm run verify:release -- <release-directory>`. This separate command checks signatures and publisher configuration. Local packaging alone does not run it.

Review dependency advisories when updating the runtime and build tools. The earlier October 2026 audit reported development-tool findings involving older `minimatch` versions. Do not run packaging or linting against untrusted source or glob patterns.

Local browser profiles contain plaintext browsing data. Keep profiles, `.env` files, signing keys, test output and installer artifacts out of Git. The ignore rules are a precaution and cannot remove files already committed; review the staged diff before every push.
