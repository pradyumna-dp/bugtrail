# Go, Rust and other languages

Bugtrail takes errors from [OpenTelemetry](https://opentelemetry.io), the common standard for what programs tell about
themselves. So it works with every language that OpenTelemetry has a library for, without a package of ours.

Bugtrail keeps **errors only**. Send it all your traces and logs if that is easier: what is no error is thrown away.

For a website, Node.js, Cloudflare Workers, Spring Boot and Android, our own SDKs do more, such as sending errors later when there is no
network.

## Tell your program where to send

Create an ingest key in your project's settings, without web addresses. Then set these environment variables for your program:

```sh
OTEL_EXPORTER_OTLP_TRACES_ENDPOINT=https://errors.example.com/otlp/v1/traces
OTEL_EXPORTER_OTLP_LOGS_ENDPOINT=https://errors.example.com/otlp/v1/logs
OTEL_EXPORTER_OTLP_HEADERS=x-bugtrail-key=bt_ingest_…
OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
OTEL_SERVICE_NAME=shop
OTEL_RESOURCE_ATTRIBUTES=service.version=1.4.0,deployment.environment.name=production
```

`service.version` becomes the release, and `deployment.environment.name` the environment. Do you send traces to another place
already? Then use [the collector](#with-the-opentelemetry-collector).

## Go

```sh
go get go.opentelemetry.io/otel go.opentelemetry.io/otel/sdk \
  go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp
```

When your program starts:

```go
exporter, err := otlptracehttp.New(ctx)
if err != nil {
	log.Fatal(err)
}
provider := sdktrace.NewTracerProvider(sdktrace.WithBatcher(exporter))
otel.SetTracerProvider(provider)
// Before it ends. Without this, the last errors are lost.
defer provider.Shutdown(ctx)
```

Go reports errors as part of a span, which stands for one piece of work, such as a request:

```go
ctx, span := otel.Tracer("shop").Start(ctx, "checkout")
// Also records a panic, which then goes on as usual.
defer span.End(trace.WithStackTrace(true))

if err := pay(order); err != nil {
	span.RecordError(err, trace.WithStackTrace(true))
}
```

`trace.WithStackTrace(true)` is what brings the files and lines. Most web frameworks have a package that starts a span for
each request, such as `otelhttp`; then take it with `trace.SpanFromContext(r.Context())`.

[The whole program](https://github.com/pradyumna-dp/bugtrail/tree/main/examples/go)

## Rust

This uses the crate [tracing](https://docs.rs/tracing). Every `error!` becomes an error in Bugtrail.

```toml
[dependencies]
opentelemetry-appender-tracing = "0.33"
opentelemetry-otlp = { version = "0.33", features = ["logs", "reqwest-rustls"] }
opentelemetry_sdk = "0.33"
tracing = "0.1"
tracing-subscriber = "0.3"

# Files and lines in the stack traces of a release build.
[profile.release]
debug = "line-tables-only"
```

When your program starts:

```rust
let exporter = LogExporter::builder().with_http().build()?;
let provider = SdkLoggerProvider::builder().with_batch_exporter(exporter).build();
// The exporter logs too. Sending that as well could go on forever.
let wanted = Targets::new()
    .with_default(LevelFilter::ERROR)
    .with_target("opentelemetry", LevelFilter::OFF)
    .with_target("hyper", LevelFilter::OFF)
    .with_target("reqwest", LevelFilter::OFF);
tracing_subscriber::registry()
    .with(OpenTelemetryTracingBridge::new(&provider).with_filter(wanted))
    .init();

// Before it ends: provider.shutdown()?;
```

To report an error with its type and stack trace, and panics too:

```rust
error!(
    exception.type = "PaymentError",
    exception.message = %problem,
    exception.stacktrace = %Backtrace::force_capture(),
    "could not pay"
);

std::panic::set_hook(Box::new(|panic| {
    error!(
        exception.type = "panic",
        exception.message = %panic,
        exception.stacktrace = %Backtrace::force_capture(),
        "panicked"
    );
}));
```

[The whole program](https://github.com/pradyumna-dp/bugtrail/tree/main/examples/rust)

## Other languages

Follow [OpenTelemetry's own guide](https://opentelemetry.io/docs/languages/) for your language, with the variables above.
Bugtrail reads the stack traces of Java, Kotlin, Python, .NET, Ruby, PHP, Go, Rust and JavaScript. With another language, the
error arrives without its frames.

## With the OpenTelemetry Collector

When your programs send to a collector already, add Bugtrail as one more exporter. This is the part to add:

```yaml
exporters:
  otlphttp/bugtrail:
    endpoint: https://errors.example.com/otlp
    headers:
      x-bugtrail-key: ${env:BUGTRAIL_KEY}

service:
  pipelines:
    logs:
      exporters: [otlphttp/bugtrail] # next to those you have
    traces:
      exporters: [otlphttp/bugtrail]
```

## What becomes an error

| From   | Kept                                                                                                                     |
| ------ | ------------------------------------------------------------------------------------------------------------------------ |
| Traces | The events called `exception` of a span. A span that only has the status "error" is not kept, because it says too little |
| Logs   | Records with the level error or fatal, and records with an `exception.type` that have no level                           |

- **The same error once.** When several spans of a trace record one error on its way up, it is kept once. A request that is sent
  again is not counted again.
- **Sampling.** If your program records only a share of its traces, the errors in the others never reach Bugtrail.
- **Details.** Attributes of the record, the span and the service are shown with the error, up to 50. The service name becomes the
  tag `service`.
- **Private data.** IP addresses, request headers, user names and the query of web addresses are left out. `enduser.id` and
  `user.id` become the user ID, which [a project can turn off](privacy.md). Everything else is cleaned like any other error.
- **Size.** A request can have up to 4 MB after unpacking, and up to 100 errors. Metrics are not taken; do not send them here.
