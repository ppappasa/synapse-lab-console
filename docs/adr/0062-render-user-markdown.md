# ADR-0062: The console draws users' Markdown as React elements, without HTML, images or unsafe links

**Date**: 2026-12-23
**Status**: accepted. Exception to the rule that user content is shown as plain text only (`docs/architecture.md` §4.6).
**Deciders**: Synapse Lab Console project owner (issue #149)

## Context

A skill's `SKILL.md`, and later rules and design documents, are Markdown meant to be read. Shown as plain text, headings, tables and code are hard to follow. The text comes from users, so drawing it must not give them a way to run script, load outside resources or imitate the console.

## Decision

1. **Only the reading page of the content store draws Markdown.** Every other user value, and every file opened in the files tab, stays plain text. The raw text is always one click away.
2. **`marked` is used for its lexer only.** `console/src/lib/markdown.tsx` turns the tokens into React elements. Its HTML output and `dangerouslySetInnerHTML` are never used.
3. **What is not drawn:** raw HTML appears as the characters it was written with; an image is replaced by its name and never requested; only absolute `http` and `https` links open, in a new tab with `noopener noreferrer nofollow`, and any other link is plain text.
4. **A document's headings start at level 2**, below the page's title, and their IDs carry a prefix so they cannot collide with the page's own.
5. **Front matter is left out** of the drawn text and shown in the raw view.

## Alternatives Considered

### Alternative 1: Render to HTML and sanitise it
- **Pros**: Less code; supports HTML inside Markdown.
- **Cons**: Safety rests on the sanitiser's configuration and updates.
- **Why not**: The console's rule against injecting HTML would be lost.

### Alternative 2: `react-markdown`
- **Pros**: Also builds React elements; widely used.
- **Cons**: Brings several dozen packages into a console that has three runtime dependencies.
- **Why not**: The few elements needed are covered by one file and one package without dependencies.

### Alternative 3: Plain text only
- **Pros**: Nothing to secure.
- **Why not**: The page exists to be read.

## Consequences

### Positive
- No path from user text to markup, even if the content security policy were loosened.

### Negative
- Diagrams and images in documents are not shown.
- Links relative to the bundle do not open.

### Risks
- A `marked` update may add token types. An unknown token falls back to its text, and `TEST-UI-053` covers the unsafe cases.
