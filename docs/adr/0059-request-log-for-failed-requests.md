# ADR-0059: The server logs failed and slow requests with a request ID, and leaves the full access log to the proxy

**Date**: 2026-12-23
**Status**: accepted
**Deciders**: Synapse Lab Console project owner (issue #138)

Builds on [ADR-0006](0006-single-binary-packaging-and-key-separated-backup.md) (a proxy in front terminates TLS) and [ADR-0058](0058-audit-refused-attempts.md) (the audit log keeps security events only).

## Context

An internal error left a short phrase in the server log and nothing about the request it belonged to. Issue #138 first asked for an access log of every request, written by the server to daily files with a retention period. The standard installation already has a proxy in front, and nginx logs every request unless told otherwise. Each client also asks for its state about every 60 seconds, some 1,440 requests a day, so a full log in the server would bury the lines that matter. The nginx example used the default format, which keeps the query string, and with it names people searched for.

## Decision

1. **Every request gets an ID made by the server**, returned as `X-Request-Id` and attached to everything logged while handling it, including work done after the answer. An ID the caller sends is ignored.
2. **One line per finished request**: method, route shape, status, error code, duration and the signed-in caller's ID. A `5xx` is an error, a request of three seconds or more a warning, the rest debug, which is off by default and switched on with `RUST_LOG=info,synapse_lab_api::request_log=debug`.
3. **Never logged**: the path as sent, the query, the body, headers, tokens and the caller's address. A request no route answers is logged as `unmatched`.
4. **Standard output only.** journald or the container runtime keeps and deletes the log.
5. **The proxy keeps the full access log.** The nginx example now leaves out the query string and the Referer and adds the request ID.

## Alternatives Considered

### Alternative 1: An access log of every request in the server's own files
- **Pros**: Works the same behind any proxy; names the caller and the route shape for every request.
- **Cons**: Rotation, retention, a full disk and their settings become ours to build and test; repeats what the proxy does.
- **Why not**: The proxy and the host's log system already do it. Should a customer need it from the server, decision 2's debug lines hold the same facts.

### Alternative 2: The request ID in the audit log
- **Pros**: Leads from an audit record to the log lines.
- **Cons**: Audit records are kept forever and logs are not, so most IDs would lead nowhere.
- **Why not**: Time, actor and route are enough to match the two.

### Alternative 3: `tower-http`'s `TraceLayer`
- **Pros**: Ready made.
- **Cons**: Its default span holds the full URI, query included, and the caller and error code need our own code anyway.
- **Why not**: One small middleware is shorter than the callbacks.

## Consequences

### Positive
- A failed request can be found from its answer or the proxy's log, with who called what.
- Searched names no longer reach the access log of an installation that uses the example.

### Negative
- The line says which request failed, not the underlying cause; [ADR-0060](0060-log-the-cause-of-internal-errors.md) adds the cause to the line logged where the error happened.
- An installed nginx configuration is not changed by an upgrade; `INSTALL.md` says to do it by hand.
- nginx's error log has a fixed format and can still hold a query string.

### Risks
- The duration includes receiving the body, so a large upload over a slow network warns although nothing is wrong. It does not include sending the answer.
- A request whose caller disconnects before the answer leaves no line.
