<div align="center">

<img src="https://raw.githubusercontent.com/pradyumna-dp/bugtrail/main/docs/images/logo.png" width="72" height="72" alt="">

<h1>bugtrail-ui</h1>

<p><strong>The Bugtrail dashboard, as static files.</strong></p>

<p>
<a href="https://www.npmjs.com/package/bugtrail-ui"><img src="https://img.shields.io/npm/v/bugtrail-ui?color=2c5bf2" alt="Version on npm"></a>
<a href="https://github.com/pradyumna-dp/bugtrail/actions/workflows/ci.yml"><img src="https://github.com/pradyumna-dp/bugtrail/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
<a href="https://github.com/pradyumna-dp/bugtrail/blob/main/LICENSE"><img src="https://img.shields.io/badge/licence-Apache%202.0-green" alt="Licence: Apache 2.0"></a>
</p>

<p>
<a href="https://github.com/pradyumna-dp/bugtrail#readme">What is Bugtrail?</a> ·
<a href="https://github.com/pradyumna-dp/bugtrail#get-started">Get started</a> ·
<a href="https://github.com/pradyumna-dp/bugtrail#packages">All packages</a> ·
<a href="https://github.com/pradyumna-dp/bugtrail/issues">Report a problem</a>
</p>

</div>

> Part of [Bugtrail](https://github.com/pradyumna-dp/bugtrail), open-source error tracking that runs in your own cloud. Your errors stay with you.

The Bugtrail web interface, built as static files in `dist`. It talks to the API on the same address, so serve
both together. On Cloudflare Workers, add this to `wrangler.toml`:

```toml
[assets]
directory = "./node_modules/bugtrail-ui/dist"
```

![The issues page of Bugtrail: a chart of events over time above a list of grouped errors](https://raw.githubusercontent.com/pradyumna-dp/bugtrail/main/docs/images/issues-light.png)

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
