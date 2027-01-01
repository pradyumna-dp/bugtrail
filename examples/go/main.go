// Reports errors of a Go program to Bugtrail, through OpenTelemetry. See docs/opentelemetry.md.
package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"time"

	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/codes"
	"go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/trace"
)

func main() {
	ctx := context.Background()
	// The address and the key come from the environment variables in the guide.
	exporter, err := otlptracehttp.New(ctx)
	if err != nil {
		log.Fatal(err)
	}
	provider := sdktrace.NewTracerProvider(sdktrace.WithBatcher(exporter))
	otel.SetTracerProvider(provider)

	if err := checkout(ctx, 17); err != nil {
		log.Println(err)
	}
	crash(ctx)

	// Sends what is left. Without this, the last errors of a program are lost.
	stopping, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	if err := provider.Shutdown(stopping); err != nil {
		log.Fatal(err)
	}
}

// An error that the program deals with.
func checkout(ctx context.Context, order int) error {
	_, span := otel.Tracer("shop").Start(ctx, "checkout")
	defer span.End()
	if err := pay(order); err != nil {
		span.RecordError(err, trace.WithStackTrace(true))
		span.SetStatus(codes.Error, "payment failed")
		return err
	}
	return nil
}

func pay(order int) error {
	return fmt.Errorf("could not pay order %d: %w", order, errors.New("card refused"))
}

// A panic. Ending the span records it, and then it goes on to whoever recovers.
func crash(ctx context.Context) {
	defer func() { log.Println("recovered:", recover()) }()
	_, span := otel.Tracer("shop").Start(ctx, "crash")
	defer span.End(trace.WithStackTrace(true))
	var stock map[string]int
	stock["shirt"] = 1
}
