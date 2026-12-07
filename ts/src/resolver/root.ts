/* Copyright (c) 2026 Richard Rodger and other contributors, MIT License */

import * as Path from 'node:path'
import { type FST } from '../multisource'


// Asked before every read a resolver makes. With no root, everything passes.
type Confine = (candidate: string, fs: FST, P: typeof Path) => boolean

// The root and each candidate are resolved through the filesystem being read,
// links followed, then compared by whole segment: `..` cannot climb out, a
// sibling whose name starts with the root's is not inside it, and a link
// inside the root is judged by where it points. Mirrors the Rust port's
// `with_root`.
function makeConfine(root?: string): Confine {
  if (null == root) {
    return () => true
  }
  return (candidate: string, fs: FST, P: typeof Path) => {
    const real = realPath(candidate, fs, P)
    if (null == real) {
      return false
    }
    const top = realPath(root, fs, P) ?? P.resolve(root)
    return within(real, top, P)
  }
}

// The path a read of `path` would reach. Where the path does not exist yet,
// the deepest part that does is resolved and the rest re-attached. A link
// that leads nowhere gives undefined, since its target could appear before
// the read. A filesystem without realpathSync has no links to follow.
function realPath(path: string, fs: FST, P: typeof Path): string | undefined {
  const full = P.resolve(path)
  if ('function' !== typeof fs.realpathSync) {
    return full
  }
  const rest: string[] = []
  let prefix = full
  for (; ;) {
    try {
      const real = fs.realpathSync(prefix) as string
      return 0 === rest.length ? real : P.join(real, ...rest.reverse())
    }
    catch (_e) { /* absent, or a link that leads nowhere */ }
    try {
      fs.lstatSync(prefix)
      return undefined
    }
    catch (_e) { /* absent: try the parent */ }
    const parent = P.dirname(prefix)
    if (parent === prefix) {
      return full
    }
    rest.push(P.basename(prefix))
    prefix = parent
  }
}

function within(candidate: string, root: string, P: typeof Path): boolean {
  const c = P.normalize(candidate)
  const r = P.normalize(root)
  return c === r || c.startsWith(r.endsWith(P.sep) ? r : r + P.sep)
}


export type { Confine }

export { makeConfine }
