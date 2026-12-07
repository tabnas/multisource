/* Copyright (c) 2025 Richard Rodger, MIT License */

import * as SystemFs from 'node:fs'

// The engine is the tabnas parser, and the plugin installs on whatever
// host grammar the application has built on it (jsonic, for one): it
// imports no grammar of its own. Nor does it ship a JSON source: an
// application that includes `.json` files registers a processor for the
// `json` kind, built with the JSON parser of its choice.
import { Tabnas, Context, Rule, Plugin } from '@tabnas/parser'
import { Directive, DirectiveOptions } from '@tabnas/directive'

import { makeJsonicProcessor } from './processor/jsonic'

type FST = typeof SystemFs

// TODO: jsonic-cli should provide basepath

// Jsonic parsing meta data. In this case, storing the dependency tree.
interface MultiSourceMeta {
  path?: string // Base path for this parse run.
  parents?: string[] // Parent source paths.
  deps?: DependencyMap // Provide an empty object to be filled.
  loads?: { n: number } // Sources loaded so far in the top-level parse.
}

// How deep a chain of sources may nest, and how many sources one top-level
// parse may load. A source referenced from two places is loaded twice, so a
// few levels of repeated references multiply into millions of loads.
const DEFAULT_MAX_DEPTH = 64
const DEFAULT_MAX_INCLUDES = 10000

// Unknown source reference file extension.
const NONE = ''

// Preload configuration: read all matching files from specified folders
// into memory before parsing starts, avoiding per-file I/O during parse.
type PreloadOptions = {
  folders: string[]               // Folders to scan (non-recursive by default)
  ext?: string[]                  // File extensions to load (default: ['.jsonic', '.json'])
  recursive?: boolean             // Recurse into subfolders (default: false)
}

// Options for this plugin.
type MultiSourceOptions = {
  resolver: Resolver // Resolve multisource spec to source
  path?: string // Base path, prefixed to paths
  markchar?: string // Character to mark start of multisource directive
  processor?: { [kind: string]: Processor }
  implictExt?: string[]
  preload?: PreloadOptions // Preload files from folders into memory
  maxDepth?: number // Deepest chain of nested sources (default 64)
  maxIncludes?: number // Most sources one top-level parse loads (default 10000)
}

// The path to the source, including base prefix (if any).
type PathSpec = {
  kind: string // Source kind, usually normalized file extension
  path?: string // Original path (possibly relative)
  full?: string // Normalized full path
  base?: string // Current base path
  abs: boolean // Path was absolute
}

// The source and where it was found.
type Resolution = PathSpec & {
  src?: string // Undefined if no resolution
  val?: any // Undefined if no resolution
  found: boolean // True if source file was found
  search?: string[] // List of searched paths.
}

// Resolve the source.
type Resolver = (
  spec: PathSpec,
  popts: MultiSourceOptions,
  rule: Rule,
  ctx: Context,
  tn: Tabnas,
) => Resolution

// Process the source into a value.
type Processor = (
  res: Resolution,
  popts: MultiSourceOptions,
  rule: Rule,
  ctx: Context,
  tn: Tabnas,
) => void

type Dependency = {
  tar: string | typeof TOP // Target that depends on source (src).
  src: string // Source that target (tar) depends on.
  wen: number // Time of resolution.
}

// A flattened dependency tree (assumes each element is a unique full path).
type DependencyMap = {
  [tar_full_path: string]: {
    [src_full_path: string]: Dependency
  }
}

// The top of the dependence tree.
const TOP = Symbol('TOP')

const MultiSource: Plugin = (tn: Tabnas, popts: MultiSourceOptions) => {
  const markchar = popts.markchar as string
  const resolver = popts.resolver as Resolver
  const processor = popts.processor as { [kind: string]: Processor }
  const maxDepth = limit(popts.maxDepth, DEFAULT_MAX_DEPTH)
  const maxIncludes = limit(popts.maxIncludes, DEFAULT_MAX_INCLUDES)

  const { deep } = tn.util

  // Normalize implicit extensions to format `.name`.
  const implictExt = (popts.implictExt || []) as string[]
  for (let extI = 0; extI < implictExt.length; extI++) {
    let ext = implictExt[extI]
    implictExt[extI] = ext.startsWith('.') ? ext : '.' + ext
  }

  tn.options({
    error: {
      multisource_not_found: 'source not found: {path}',
      multisource_cycle: 'source includes itself: {path}',
      multisource_depth: 'source nesting is too deep: {path}',
      multisource_includes: 'too many sources loaded: {path}',
    },
    hint: {
      // TODO: use $details for more explanation in error message.
      // In particular to show resolved absolute path.
      multisource_not_found:
        'The source path {path} was not found.\n\nSearch paths:\n{searchstr}',
      multisource_cycle:
        'Including {path} here would loop forever:\n\n{loop}\n\n' +
        'A source may be included from more than one place, but it cannot ' +
        'be an ancestor of itself.',
      multisource_depth:
        'Loading {path} would nest sources more than {max} deep.\n\n' +
        'Each source is loaded inside the parse that referenced it, so an ' +
        'unbounded chain would exhaust the stack. Raise maxDepth if the ' +
        'chain is genuine.',
      multisource_includes:
        'Loading {path} would load more than {max} sources in one parse.\n\n' +
        'A source is loaded again each time it is referenced, so a source ' +
        'that references another twice doubles the work at every level ' +
        'below it. Raise maxIncludes if the document genuinely needs more.',
    },
  })

  // Define a directive that can load content from multiple sources.
  let dopts: DirectiveOptions = {
    name: 'multisource',
    open: markchar,
    rules: {
      open: {
        val: {},
        pair: {
          c: (r: Rule) => r.lte('pk')
        },
      }
    },
    action: function multisourceStateAction(rule: Rule, ctx: Context) {
      let from = rule.parent.name
      let spec = rule.child.node

      let res = resolver(spec, popts, rule, ctx, tn)

      if (null == res || !res.found) {
        return rule.parent?.o0.bad('multisource_not_found', {
          ...(res || {}),
          searchstr: (res?.search || [res?.full]).join('\n'),
        })
      }

      let fullpath =
        null != res.full ? res.full : null != res.path ? res.path : 'no-path'

      res.kind = null == res.kind ? NONE : res.kind

      // Pass down any meta info.
      let msmeta: MultiSourceMeta = ctx.meta?.multisource || {}

      // Copy rather than push into the inherited array: it is shared with
      // every sibling include at this level, so mutating it made `parents`
      // an accumulating visit-log rather than the ancestor chain — which
      // would make the cycle check below fire on a diamond (two siblings
      // both including one file), not just on a real loop.
      let parents = [...(msmeta.parents || [])]
      if (null != msmeta.path) {
        parents.push(msmeta.path)
      }

      // Cycle check. Without it, a → b → a recurses until the stack
      // overflows: a RangeError from somewhere deep in the engine, with
      // no source position and no indication of which files are at
      // fault. Compare against the ancestor chain, so a file included
      // twice from different branches is still fine — that is reuse, not
      // a cycle.
      if (parents.includes(fullpath)) {
        const loop = [...parents.slice(parents.indexOf(fullpath)), fullpath]
        return rule.parent?.o0.bad('multisource_cycle', {
          path: fullpath,
          loop: loop.join(' -> '),
        })
      }

      if (maxDepth <= parents.length) {
        return rule.parent?.o0.bad('multisource_depth', {
          path: fullpath,
          max: maxDepth,
        })
      }

      const loads = loadCount(msmeta, ctx)
      if (maxIncludes <= loads.n) {
        return rule.parent?.o0.bad('multisource_includes', {
          path: fullpath,
          max: maxIncludes,
        })
      }
      loads.n++

      let meta: any = {
        ...(ctx.meta || {}),
        fileName: res.path,
        multisource: {
          ...msmeta,
          parents,
          path: res.full,
          loads,
        },
      }

      if (rule.k.path && Array.isArray(rule.k.path)) {
        meta.path = { base: rule.k.path.slice(0) }
      }

      // Build dependency tree branch.
      if (msmeta.deps) {
        let depmap = msmeta.deps as DependencyMap
        let parent = (msmeta.path || TOP) as string
        if (null != parent) {
          let dep: Dependency = {
            tar: parent,
            src: fullpath,
            wen: Date.now(),
          }
          // `depmap` is supplied by the caller (see MultiSourceMeta.deps),
          // so its prototype is not ours to choose: read and write through
          // own-property operations. On a plain object a path named
          // __proto__ reads back Object.prototype, and the dependency
          // record would then be written onto it.
          const bucket =
            Object.prototype.hasOwnProperty.call(depmap, parent)
              ? depmap[parent]
              : Object.create(null)
          Object.defineProperty(depmap, parent, {
            value: bucket, writable: true, enumerable: true, configurable: true,
          })
          bucket[fullpath] = dep
        }
      }

      // ctx.meta = meta
      let ctxproc = {
        ...ctx,
        meta,
      }

      // let proc = processor[res.kind] || processor[NONE]
      let proc = getProcessor(res.kind, processor)
      proc(res, popts, rule, ctxproc as Context, tn)

      // Handle the {@foo} case, injecting keys into parent map.
      if ('pair' === from) {
        if (ctx.cfg.map.merge) {
          rule.parent.parent.node = ctx.cfg.map.merge(
            rule.parent.parent.node,
            res.val,
            rule,
            ctx,
          )
        }
        else if (ctx.cfg.map.extend) {
          rule.parent.parent.node = deep(rule.parent.parent.node, res.val)
        }
        else {
          Object.assign(rule.parent.node, res.val)
        }
      }
      else {
        rule.node = res.val
      }

      return undefined
    },

    custom: (tn: any, { OPEN, name }: any) => {
      // Handle special case of @foo first token - assume a map
      tn.grammar({
        rule: {
          val: {
            open: [
              {
                s: [OPEN],
                c: (r: Rule) => 0 < r.n.pk && 'pair' != r.parent.name,
                b: 1,
              },
              {
                s: [OPEN],
                c: (r: Rule) => 0 === r.d,
                p: 'map',
                b: 1,
                n: { [name + '_top']: 1 },
              },
            ],
          },
          map: {
            open: [{
              s: [OPEN],
              c: (r: Rule) => 1 === r.d && 1 === r.n[name + '_top'],
              p: 'pair',
              b: 1,
              // Allocate the implicit top-level map node here (the core no
              // longer auto-allocates; @tabnas/json's @object$ only runs for
              // `{`). Without this the pushed `pair` is seeded with an
              // undefined node, so the builtin pair-close (pairval) throws
              // when a pair follows a leading `@` directive (`@a.jsonic b:2`).
              // The directive action's map-merge then writes into this same
              // shared node.
              a: '@object$',
              k: { object$: { implicit: true } },
            }],
            close: [{
              s: [OPEN],
              c: (r: Rule) => 0 < r.n.pk,
              b: 1,
            }],
          },
          pair: {
            close: [{
              s: [OPEN],
              c: (r: Rule) => 0 < r.n.pk,
              b: 1,
            }],
          },
        },
      }, {
        rule: { alt: { g: name } },
      })
    },
  }

  tn.use(Directive as any, dopts)
}

// Convenience maker for Processors
function makeProcessor(process: (src: string, res: Resolution) => any) {
  return (res: Resolution) => (res.val = process(res.src as string, res))
}

// Default is just to insert file contents as a string.
const defaultProcessor = makeProcessor((src: string) => src)


// let proc = processor[res.kind] || processor[NONE]
function getProcessor(kind: string, procmap: Record<string, Processor>): Processor {
  let proc: Processor = procmap[NONE]
  let procref = procmap[kind]

  // Allow one level of aliasing
  if ('string' === typeof procref) {
    proc = procmap[procref]
  }
  else if ('function' === typeof procref) {
    proc = procref
  }

  return proc
}


// A limit that is not a positive number is the default, as zero is unset in
// the Go and Rust ports. Infinity lifts it.
function limit(value: unknown, fallback: number): number {
  return 'number' === typeof value && 0 < value ? value : fallback
}

// One count per top-level parse, kept on that parse's context and handed by
// reference to every nested parse beneath it.
function loadCount(msmeta: MultiSourceMeta, ctx: Context): { n: number } {
  return msmeta.loads ?? (ctx.u.multisource_loads ??= { n: 0 })
}


const jsonicProcessor = makeJsonicProcessor()

MultiSource.defaults = {
  markchar: '@',
  processor: {
    [NONE]: defaultProcessor,
    jsonic: jsonicProcessor,
    jsc: jsonicProcessor,
    // No `json` entry: a `.json` source is raw text, as any kind without a
    // processor is, until the application registers one. Nor a `js` entry:
    // a `.js` source is text unless the application registers the processor
    // that runs it (`@tabnas/multisource/processor/js`).
  },
  implictExt: ['jsonic', 'jsc', 'json'],
  maxDepth: DEFAULT_MAX_DEPTH,
  maxIncludes: DEFAULT_MAX_INCLUDES,
}

// The source kind is the extension of the LAST path segment (without the
// dot), or NONE when that segment has no dot.
//
// It must be segment-scoped: matching `/\.([^.]*)$/` against the whole path
// makes a dot anywhere in a parent folder (`/my.app/conf`, `a.d/foo`) produce
// a bogus kind such as `app/conf`, which is not NONE — so the resolvers skip
// the implicit-extension search entirely and an extensionless reference under
// a dotted folder is reported as not found. Mirrors Go's extKind, which is
// segment-scoped via path.Ext.
function extKind(full?: string): string {
  if (null == full) {
    return NONE
  }
  let seg = (full.match(/[^\\/]*$/) as string[])[0]
  return (seg.match(/\.([^.]*)$/) || [NONE, NONE])[1]
}

// Whether a path starts at a drive root, `C:\` or `C:/`, which makes it
// absolute on any platform. `C:x` is relative to the drive's working folder.
function isDriveAbsolute(path?: string): boolean {
  return null != path && /^[A-Za-z]:[\\/]/.test(path)
}

function resolvePathSpec(
  popts: MultiSourceOptions,
  ctx: Context,
  spec: any,
  resolvefolder: (path: string, fs: FST) => string,
): PathSpec {
  const fs = ctx.meta?.fs || SystemFs
  let msmeta = ctx.meta?.multisource
  let base = resolvefolder(
    null == msmeta || null == msmeta.path ? popts.path : msmeta.path,
    fs
  )

  let path =
    'string' === typeof spec
      ? spec
      : null != spec.path
        ? '' + spec.path
        : undefined

  let abs = !!(path?.startsWith('/') || path?.startsWith('\\') ||
    isDriveAbsolute(path))
  let full = abs
    ? path
    : null != path && '' != path
      ? null != base && '' != base
        ? base + '/' + path
        : path
      : undefined

  let kind = extKind(full)

  let res: Resolution = {
    kind,
    path,
    full,
    base,
    abs,
    found: false,
  }

  return res
}

// Preload all files matching the given extensions from the specified folders
// into a flat map keyed by full resolved path.
function preloadFiles(
  opts: PreloadOptions,
  fs?: FST,
): { [fullpath: string]: string } {
  const _fs = fs || SystemFs
  const Path = require('node:path')
  const ext = (opts.ext || ['.jsonic', '.json']).map(e =>
    e.startsWith('.') ? e : '.' + e
  )
  const recursive = opts.recursive || false
  // Keyed by resolved file path: a file or directory literally named
  // __proto__ would otherwise not be recorded as a key at all.
  const filemap: { [fullpath: string]: string } = Object.create(null)

  function scanFolder(folder: string) {
    let entries: string[]
    try {
      entries = _fs.readdirSync(folder) as unknown as string[]
    } catch (_e) {
      return
    }
    for (const name of entries) {
      const full = Path.resolve(folder, name)
      let stat
      try {
        stat = _fs.statSync(full)
      } catch (_e) {
        continue
      }
      if (stat.isDirectory()) {
        if (recursive) scanFolder(full)
      }
      else if (stat.isFile()) {
        if (ext.some((e: string) => name.endsWith(e))) {
          try {
            filemap[full] = _fs.readFileSync(full).toString()
          } catch (_e) { /* skip unreadable */ }
        }
      }
    }
  }

  for (const folder of opts.folders) {
    scanFolder(Path.resolve(folder))
  }

  return filemap
}


// Plugin meta data
const meta = {
  name: 'MultiSource',
}

// VERSION is this package's version. It MUST equal package.json "version":
// the release orchestrator rewrites both, and test/version.test.ts fails the
// build if they drift. Mirrors `const VERSION` in go/multisource.go.
const VERSION = '0.7.0'

export type {
  Resolver,
  Resolution,
  Processor,
  MultiSourceOptions,
  PreloadOptions,
  Dependency,
  DependencyMap,
  MultiSourceMeta,
  PathSpec,
  FST,
}

export {
  MultiSource,
  DEFAULT_MAX_DEPTH,
  DEFAULT_MAX_INCLUDES,
  resolvePathSpec,
  extKind,
  isDriveAbsolute,
  preloadFiles,
  NONE,
  TOP,
  meta,
  VERSION,
}

