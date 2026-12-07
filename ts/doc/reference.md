# Reference

Complete API surface of `@tabnas/multisource`. The package is CommonJS;
imports below use ESM syntax for brevity.

## Installation

```sh
npm install @tabnas/multisource @tabnas/parser @tabnas/jsonic
```

Peer dependencies: `@tabnas/parser` (the engine) and `@tabnas/directive`.
multisource also composes with `@tabnas/path` when your app installs
it. The host grammar is yours to choose:
these examples install `@tabnas/jsonic`, which multisource does not depend on.

## Entry points (package exports)

| Specifier | Exports |
| --- | --- |
| `@tabnas/multisource` | `MultiSource`, `resolvePathSpec`, `extKind`, `isDriveAbsolute`, `preloadFiles`, `NONE`, `TOP`, `DEFAULT_MAX_DEPTH`, `DEFAULT_MAX_INCLUDES`, `meta`, and all types |
| `@tabnas/multisource/resolver/mem` | `makeMemResolver`, `buildPotentials` |
| `@tabnas/multisource/resolver/file` | `makeFileResolver` |
| `@tabnas/multisource/resolver/pkg` | `makePkgResolver` |
| `@tabnas/multisource/processor/jsonic` | `makeJsonicProcessor` |
| `@tabnas/multisource/processor/js` | `makeJavaScriptProcessor` |

## `MultiSource`

```ts
const MultiSource: Plugin
```

The plugin. Install it with `tn.use(MultiSource, options)` on a `Tabnas`
instance that already has a grammar (typically `jsonic`).

```ts
import { Tabnas } from '@tabnas/parser'
import { jsonic } from '@tabnas/jsonic'
import { MultiSource } from '@tabnas/multisource'

new Tabnas().use(jsonic).use(MultiSource, options)
```

`MultiSource.defaults` holds the default options (see below).

## `MultiSourceOptions`

```ts
type MultiSourceOptions = {
  resolver: Resolver
  path?: string
  markchar?: string
  processor?: { [kind: string]: Processor }
  implictExt?: string[]
  preload?: PreloadOptions
  maxDepth?: number
  maxIncludes?: number
}
```

| Field | Type | Default | Purpose |
| --- | --- | --- | --- |
| `resolver` | `Resolver` | required | Resolves a reference to source content. |
| `path` | `string` | (none) | Base path prefixed to relative references. |
| `markchar` | `string` | `'@'` | Single character that opens a reference. |
| `processor` | `{ [kind]: Processor }` | see defaults | Per-kind source transformers. |
| `implictExt` | `string[]` | `['jsonic','jsc','json']` | Extensions tried when a reference has none. Normalised to begin with `.`. |
| `preload` | `PreloadOptions` | (none) | Reserved option for preload configuration (see `preloadFiles`). |
| `maxDepth` | `number` | `64` | How deep a chain of sources may nest. Loading one deeper raises `multisource_depth`. |
| `maxIncludes` | `number` | `10000` | How many sources one top-level parse may load, counting every reference, nested ones included. Loading one more raises `multisource_includes`. |

A `maxDepth` or `maxIncludes` that is not a positive number takes the
default. The package exports the defaults as `DEFAULT_MAX_DEPTH` and
`DEFAULT_MAX_INCLUDES`.

Note the spelling `implictExt` (this is the actual property name).

### Default options

```ts
MultiSource.defaults = {
  markchar: '@',
  processor: {
    '':       defaultProcessor,   // raw string passthrough
    jsonic:   jsonicProcessor,
    jsc:      jsonicProcessor,
  },
  implictExt: ['jsonic', 'jsc', 'json'],
  maxDepth: 64,
  maxIncludes: 10000,
}
```

The empty-string key (`NONE`) is the fallback processor used when no kind
matches.

## Resolvers

A resolver is any function of type `Resolver`. Three are provided.

### `makeMemResolver`

```ts
import { makeMemResolver } from '@tabnas/multisource/resolver/mem'
function makeMemResolver(filemap: { [fullpath: string]: string }): Resolver
```

Resolves references against an in-memory `path → content` map. Tries implicit
extensions and `index` files when the reference has no extension.

### `makeFileResolver`

```ts
import { makeFileResolver } from '@tabnas/multisource/resolver/file'

type PathFinder = (spec: any) => string
type FileResolverOptions = {
  pathfinder?: PathFinder
  preload?: { [fullpath: string]: string }
  root?: string
}

function makeFileResolver(
  pathfinderOrOpts?: PathFinder | FileResolverOptions
): Resolver
```

Reads from `node:fs`, or from `ctx.meta.fs` when a virtual filesystem is
passed in the parse meta. The resolver reads the real filesystem with the
platform's own path rules, whether it arrives as `node:fs` itself, as a copy
of it, or not at all. It reads any other filesystem with the rules of
`path.posix`, except for a path that starts at a drive root, `C:\` or `C:/`,
which keeps the rules of `path.win32` on every platform. Argument forms:

- omitted. Read straight from the resolved path.
- a `PathFinder` function. Rewrite the spec to a path before resolving.
- a `FileResolverOptions` object. Supply a `pathfinder`, a `preload` map,
  and/or a `root`. Preloaded content is checked before disk.

`root` confines every candidate path to one directory. The resolver follows
symbolic links in both the candidate and the root, then compares them by
whole path segment, so neither `../` nor a sibling directory whose name
starts with the root's name reaches outside it, and a link inside the root
passes only if its target does. The resolver refuses a link that leads
nowhere. A path outside the root reads as not found whether or not it
exists. The same rule applies to a preloaded path. A relative root resolves
against the working directory. Without a root the resolver reads
wherever a reference points.

When a reference has no extension, the resolver also tries `node_modules`
lookups (up to 7 levels up), implicit extensions, and `index` files.

### `makePkgResolver`

```ts
import { makePkgResolver } from '@tabnas/multisource/resolver/pkg'
function makePkgResolver(options: {
  require: Function | string | string[]
  root?: string
}): Resolver
```

Resolves references through Node module resolution. `options.require`:

- a `require` function, used as `require.resolve`.
- a `string`, a single `node_modules` search root.
- a `string[]`, multiple search roots.

Resolution order: `require.resolve`, then a `node_modules` walk up the tree,
then the `require.main.paths`, then implicit-extension potentials, then a
direct filesystem check (which also supports `ctx.meta.fs`).

`options.root` confines every path the resolver reads, by the same rule as
`root` on the file resolver.

## Processors

A processor is any function of type `Processor`. It must assign the parsed
value to `res.val`. Defaults:

| Kind | Behaviour |
| --- | --- |
| `''` (NONE) | Returns the raw source string unchanged. |
| `jsonic`, `jsc` | Re-parses the source through the current engine. |

There is no `js` default: a `.js` source is its raw text unless you register
`makeJavaScriptProcessor` for the `js` kind.

There is no `json` default: multisource ships no JSON parser, so a `.json`
source is its raw text until you register a processor for the
`json` kind, with the JSON parser of its choice:

```ts
const strict = Jsonic.make('json')
new Tabnas().use(jsonic).use(MultiSource, {
  processor: {
    json: (res) => { res.val = null == res.src ? undefined : strict(res.src) },
  },
})
```

### `makeJsonicProcessor`

```ts
import { makeJsonicProcessor } from '@tabnas/multisource/processor/jsonic'
function makeJsonicProcessor(): Processor
```

Returns a processor that re-parses `res.src` through the engine (`tn.parse`),
inheriting the current grammar, so nested references resolve recursively.
Used for `.jsonic` and `.jsc` by default.

### `makeJavaScriptProcessor`

```ts
import { makeJavaScriptProcessor } from '@tabnas/multisource/processor/js'
function makeJavaScriptProcessor(opts?: {}): Processor
```

Returns a processor that `require`s the resolved module by its full path and
returns its export (preferring `module.exports.default`). Loading a module
runs it, so the default set leaves this processor out. Register it for the
`js` kind only for sources you trust:

```ts
new Tabnas().use(jsonic).use(MultiSource, {
  resolver: makeFileResolver(),
  processor: { js: makeJavaScriptProcessor() },
})
```

`.js` is not an implicit extension, so `@"conf.js"` names such a source but
`@"conf"` does not find it. Add `'js'` to `implictExt` to search for it.

### Processor aliasing

A processor entry may be a *string* naming another kind. The plugin resolves
one level of aliasing, so `{ conf: 'jsonic' }` makes `.conf` files parse as
jsonic.

## Utilities

### `resolvePathSpec`

```ts
function resolvePathSpec(
  popts: MultiSourceOptions,
  ctx: Context,
  spec: any,
  resolvefolder: (path: string, fs: FST) => string,
): PathSpec
```

Normalises a reference (a string, or an object with a `path` key) into a
`PathSpec`: detects absolute paths, joins the base, and extracts the `kind`
from the extension. A path counts as absolute when it starts with `/` or
`\`, or at a drive root as `isDriveAbsolute` decides, and the base never
prefixes an absolute path. Used internally by every resolver; exported so
custom resolvers can reuse it.

### `extKind`

```ts
function extKind(full?: string): string
```

The source `kind` of a path: the extension of its **last segment**, without the
dot, or `NONE` when that segment has no dot. Segment-scoped, so a dot in a
parent folder (`/my.app/conf`) does not invent a kind and block the
implicit-extension search. Used by `resolvePathSpec` and by every bundled
resolver; exported so custom resolvers classify paths identically.

### `isDriveAbsolute`

```ts
function isDriveAbsolute(path?: string): boolean
```

Whether a path starts at a drive root, `C:\` or `C:/`, which makes it absolute
on every platform. `C:x` names a file relative to the working folder of drive
C, so it stays relative. `resolvePathSpec` and the file resolver both use it,
and a custom resolver can use it to read a drive the same way.

### `preloadFiles`

```ts
function preloadFiles(
  opts: PreloadOptions,
  fs?: FST,
): { [fullpath: string]: string }

type PreloadOptions = {
  folders: string[]
  ext?: string[]          // default: ['.jsonic', '.json']
  recursive?: boolean     // default: false
}
```

Scans the given folders and returns a flat map of full path → file contents
for files matching `ext`. Set `recursive` to descend into subfolders.
Non-existent folders and unreadable files are skipped silently. Feed the
result to `makeFileResolver({ preload })`.

### `NONE` and `TOP`

```ts
const NONE = ''            // the unknown/empty kind
const TOP: unique symbol   // marker for the top of the dependency tree
```

### `meta`

```ts
const meta = { name: 'MultiSource' }
```

Plugin metadata.

## Parse meta

Pass these under the second argument to `parse(src, meta)`:

| Key | Type | Purpose |
| --- | --- | --- |
| `fs` | filesystem object | Virtual filesystem for file/pkg resolvers. |
| `fileName` | `string` | Name used in error messages. |
| `multisource.path` | `string` | Base path for this parse run. |
| `multisource.deps` | `DependencyMap` | Empty object to be filled with the dependency tree. |
| `multisource.parents` | `string[]` | Parent source paths (managed by the plugin). |

## Types

```ts
type PathSpec = {
  kind: string      // source kind (extension without the dot), or ''
  path?: string     // original (possibly relative) path
  full?: string     // normalised full path
  base?: string     // current base path
  abs: boolean      // true if the path was absolute
}

type Resolution = PathSpec & {
  src?: string      // loaded source text, undefined if not found
  val?: any         // processed value
  found: boolean    // true if a source was found
  search?: string[] // paths the resolver tried
}

type Resolver = (
  spec: PathSpec,
  popts: MultiSourceOptions,
  rule: Rule,
  ctx: Context,
  tn: Tabnas,
) => Resolution

type Processor = (
  res: Resolution,
  popts: MultiSourceOptions,
  rule: Rule,
  ctx: Context,
  tn: Tabnas,
) => void

type Dependency = {
  tar: string | typeof TOP  // the target that depends on the source
  src: string               // the source depended upon
  wen: number               // resolution timestamp (Date.now())
}

type DependencyMap = {
  [tar_full_path: string]: {
    [src_full_path: string]: Dependency
  }
}

type MultiSourceMeta = {
  path?: string
  parents?: string[]
  deps?: DependencyMap
  loads?: { n: number }  // sources loaded so far, shared with nested parses
}
```

## Errors

| Code | Message | When |
| --- | --- | --- |
| `multisource_not_found` | `source not found: {path}` | The resolver returned `found: false` (no source at any searched path). |
| `multisource_cycle` | `source includes itself: {path}` | The reference resolves to a source that is already an ancestor of this one (`a → b → a`). The hint shows the loop. Including one source from two different branches is reuse, not a cycle, and is allowed. |
| `multisource_depth` | `source nesting is too deep: {path}` | Loading the source would nest sources more than `maxDepth` deep. |
| `multisource_includes` | `too many sources loaded: {path}` | Loading the source would take the parse past `maxIncludes` loads. Every reference counts, so two references to one source count as two loads. |

The error includes the searched paths and the source location, for example `...:1:3` (line:column) or `fileName:line:column` when a `fileName` meta is
supplied.
