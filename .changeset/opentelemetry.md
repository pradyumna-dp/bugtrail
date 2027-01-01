---
"bugtrail-core": minor
"bugtrail-ui": minor
---

Take errors from OpenTelemetry, at `/otlp/v1/logs` and `/otlp/v1/traces`. Programs in Go, Rust, Java, Python, .NET, Ruby, PHP
and others can report without a package of ours. Stack traces of these languages are read, and frames of their libraries
are told apart from your own. New platforms: `python`, `dotnet`, `php`, `ruby` and `other`.
