# bugtrail-ui

The Bugtrail web interface, built as static files in `dist`. It talks to the API on the same address, so serve
both together. On Cloudflare Workers, add this to `wrangler.toml`:

```toml
[assets]
directory = "./node_modules/bugtrail-ui/dist"
```

People log in with an account. Create the first one with `bugtrail user invite you@example.com --owner`.
Logging in needs HTTPS, except on `localhost`. Hosting the UI on another address than the API is not
supported yet.

## Develop

```sh
pnpm --dir examples/workers demo   # a local database with two weeks of made-up errors
pnpm --dir examples/workers dev    # serves the built UI on http://localhost:8787
```

The colours, fonts and components come from the Bugtrail design system. `design/tokens.json` is its export;
`pnpm build` turns it into `src/styles/tokens.css`, and a test checks that every pair of colours is readable.
`src/styles/components.css` styles the components, `src/styles/app.css` the frame and the pages. Fonts and icons ship with the app: nothing is loaded from another
server. Their licences are in `public/third-party-licenses.txt`; update it when React, the icons or the fonts change.
