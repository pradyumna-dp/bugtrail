---
"bugtrail-cli": patch
"bugtrail-core": patch
---

With source maps, every component that led to a React error has its real name. Class components, and components that use
no props and no hooks, kept the short name from the build or were left out. Update Bugtrail, then upload the source
maps of your next release with the new version.
