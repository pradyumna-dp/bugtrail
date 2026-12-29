---

'bugtrail-sdk-node': patch
'bugtrail-sdk-core': patch
---

The Node SDK names files from the folder the app was started in, such as `src/orders.ts`, not by their full path. Full paths could hold a user name, and split one error into an issue for each machine. Errors from Node apps that were reported before start new issues once.
