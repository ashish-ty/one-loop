# Previews live on a separate wildcard domain

A Preview is served at `https://<run>-<port>.<preview-domain>`, where the preview domain is a different parent domain from the app's. Login reaches it through a short-lived signed token handed off from the app. We chose this so that dev servers work unmodified (root-relative assets and HMR), and so that code running in a Preview, which comes from an agent's branch, can never read or set one-loop's session cookie. The cost is a wildcard DNS record and a certificate for each install, which the bundled Caddy can handle.

## Considered Options

- **Path-based (`/preview/<run>/<port>/`):** no DNS work, but many dev servers break behind a path prefix, and Previews share the app's origin.
- **Subdomains of the app's own domain:** one wildcard, but a shared parent domain makes cookie scoping fragile.
