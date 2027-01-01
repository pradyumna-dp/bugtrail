// Reports errors of a Rust program to Bugtrail, through OpenTelemetry. See docs/opentelemetry.md.
use std::backtrace::Backtrace;

use opentelemetry_appender_tracing::layer::OpenTelemetryTracingBridge;
use opentelemetry_otlp::LogExporter;
use opentelemetry_sdk::logs::SdkLoggerProvider;
use tracing::{error, level_filters::LevelFilter};
use tracing_subscriber::{filter::Targets, prelude::*};

fn main() {
    // The address and the key come from the environment variables in the guide.
    let exporter = LogExporter::builder().with_http().build().expect("a valid address");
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

    std::panic::set_hook(Box::new(|panic| {
        error!(
            exception.type = "panic",
            exception.message = %panic,
            exception.stacktrace = %Backtrace::force_capture(),
            "panicked"
        );
    }));

    if let Err(problem) = pay(17) {
        error!(
            exception.type = "PaymentError",
            exception.message = %problem,
            exception.stacktrace = %Backtrace::force_capture(),
            "could not pay"
        );
    }
    let _ = std::panic::catch_unwind(|| crash(&[]));

    // Sends what is left. Without this, the last errors of a program are lost.
    provider.shutdown().expect("the errors were sent");
}

fn pay(order: u32) -> Result<(), String> {
    Err(format!("card refused for order {order}"))
}

fn crash(stock: &[u32]) -> u32 {
    stock[3]
}
