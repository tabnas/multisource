# Divergences

TypeScript is the canonical implementation; the Go and Rust ports track
it. This file records where a port produces a **different result for the
same input**.

No divergence is recorded. The two that stood here, both in the Rust
port, were closed in 0.7.0 by bringing TypeScript and Go to the Rust
behaviour:

- **A `.js` source is text in every port.** TypeScript no longer runs
  one by default, and `.js` is no longer an implicit extension. Its
  JavaScript processor stays exported, for an application that registers
  it; see "Not divergences" below. The shared fixtures
  [`test/spec/kinds.tsv`](test/spec/kinds.tsv) and
  [`test/spec/implicit.tsv`](test/spec/implicit.tsv) hold every runtime
  to both halves.
- **A chain of sources is capped in every port.** Nesting deeper than
  `maxDepth` (`MaxDepth` in Go, `max_depth` in Rust), 64 by default,
  raises `multisource_depth`. Every port also caps the sources one
  top-level parse loads, at `maxIncludes` (`MaxIncludes`,
  `max_includes`), 10,000 by default, raising `multisource_includes`.
  [`test/spec/limits.tsv`](test/spec/limits.tsv) holds every runtime to
  both.

## Not divergences

These differ in SHAPE rather than in result, and are listed so that
nobody records them as parity debt later. `rs/README.md` covers them for
readers.

- **The filesystem is a typed option.** TypeScript injects one per parse
  as `ctx.meta.fs`, because a JavaScript metadata object can carry the
  `node:fs` module. A `tabnas::Value` cannot carry a trait object, so
  `SourceFs` lives on `MultiSourceOptions` or on a resolver. Go's
  `MultiSourceOptions.FS` makes the same move.
- **The dependency tree goes to a sink.** TypeScript fills an object the
  caller passed in the parse metadata; a Rust metadata value cannot be
  written back to, so `MultiSourceOptions::with_deps` takes the
  destination. `TOP` is a sentinel string rather than a `Symbol`, as in
  Go.
- **Options are a struct with builder methods**, and a resolver or
  processor is a trait object, rather than entries on an open object.
- **TypeScript ships an opt-in JavaScript processor**,
  `@tabnas/multisource/processor/js`, which runs a `.js` source and
  takes its exports as the value. Go and Rust have no JavaScript runtime
  and so no counterpart. Without it registered, TypeScript reads a `.js`
  source as text, as the ports do.

## How the columns below were measured

- **Rust** was executed, by the tests named in each row.
- **Go** was executed, in this repository, through the same in-memory
  resolver the fixtures use.
- **TypeScript** was executed, by its own suite in a wired checkout
  (`cd ts && npm test`, with the sibling packages built). Each
  TypeScript cell is cited to the assertion in the canonical suite that
  measures it, or, where no assertion covers it, marked as read from
  `ts/src/multisource.ts` and labelled as such. A cell read from source
  is a claim about the code, not a measurement, and is written that way
  rather than dressed up as one.

## Where Rust matches TypeScript and Go does not

Recorded so these are not "aligned" to Go by mistake. Both are gaps the
Go port documents in
[`go/doc/concepts.md`](go/doc/concepts.md).

| case | TypeScript | Go | Rust |
|---|---|---|---|
| a processor entry naming another kind (`{foo: 'jsonic'}`) | the aliased processor runs | the entry cannot be expressed, so the kind falls back to raw text | the aliased processor runs |
| `map.merge` | called once with the whole enclosing node | called once per key | called once with the whole enclosing node |

The first is pinned by
`a_processor_alias_matches_typescript_where_go_cannot`; its TypeScript
cell is the canonical `custom-ext` assertion, and its Go cell was
executed here. The second is pinned by `map_merge_is_used_for_the_splice`
and is visible in `ts/src/multisource.ts`, which assigns
`ctx.cfg.map.merge(gp.node, res.val, rule, ctx)` to the grandparent node.

A third row stood here until tabnas/multisource#50 was repaired: a
numeric `path` in an object-form directive, which Go rendered with
`fmt.Sprintf("%v", p)` and so named `1e+20` where the canonical names
`100000000000000000000`. Go now spells such a reference the way
ECMAScript `Number::toString` does, and every runtime is held to it by
[`test/spec/numeric-path.tsv`](test/spec/numeric-path.tsv), so the row
is gone rather than merely marked fixed.
