# Bugtrail event format

`schema/event-batch.schema.json` describes the body of `POST /api/v1/events`, the native JSON format.

`fixtures/valid` must be accepted and `fixtures/invalid` rejected by every implementation. The
server's tests check the fixtures against both the schema and the real parser, so they cannot drift.
Later SDKs, including the JVM ones, should test against the same files.
