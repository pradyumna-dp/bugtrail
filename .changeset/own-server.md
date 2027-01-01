---
"bugtrail-runtime-node": minor
"create-bugtrail": minor
"bugtrail-cli": minor
---

Run Bugtrail on your own server: `create-bugtrail --on docker` makes a project with its own Postgres, and `--on node` one
for Node.js alone. New package `bugtrail-runtime-node`, which also puts Bugtrail on a path of an Express, Fastify or other Node.js
app. There are a Docker image and files for Kubernetes. The `bugtrail` commands work there without wrangler.
