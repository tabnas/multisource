/* Copyright (c) 2021-2025 Richard Rodger and other contributors, MIT License */

import * as SystemFs from 'node:fs'
import * as Path from 'node:path'
import { type FST, MultiSourceOptions, Resolver, Resolution, resolvePathSpec, extKind, isDriveAbsolute, NONE } from '../multisource'
import { Rule, Context } from '@tabnas/parser'
import { buildPotentials } from './mem'
import { makeConfine } from './root'


type PathFinder = (spec: any) => string

type FileResolverOptions = {
  pathfinder?: PathFinder
  preload?: { [fullpath: string]: string }  // Preloaded file contents by full path
  root?: string  // Refuse any path that resolves outside this directory
}

export function makeFileResolver(
  pathfinderOrOpts?: PathFinder | FileResolverOptions
): Resolver {

  let pathfinder: PathFinder | undefined
  let preload: { [fullpath: string]: string } | undefined
  let root: string | undefined

  if ('function' === typeof pathfinderOrOpts) {
    pathfinder = pathfinderOrOpts
  }
  else if (null != pathfinderOrOpts) {
    pathfinder = pathfinderOrOpts.pathfinder
    preload = pathfinderOrOpts.preload
    root = pathfinderOrOpts.root
  }

  const confine = makeConfine(root)

  return function FileResolver(
    spec: any,
    popts: MultiSourceOptions,
    _rule: Rule,
    ctx: Context,
  ): Resolution {
    const fs = ctx.meta?.fs || SystemFs
    const foundSpec = pathfinder ? pathfinder(spec) : spec
    const disk = readsDisk(fs)

    const ps = resolvePathSpec(popts, ctx, foundSpec, makeResolveFolder(disk))
    let src = undefined

    let search: string[] = []

    if (null != ps.full) {
      const P = pathRules(ps.full, disk)
      ps.full = P.resolve(ps.full)

      search.push(ps.full)

      // A path outside the root reads as absent, whether or not it exists.
      // Then preloaded files, then disk.
      const read = (path: string) =>
        confine(path, fs, P) ? preload?.[path] ?? load(path, fs) : undefined

      src = read(ps.full)

      if (null == src) {
        const potentials: string[] = []

        // Special case: support npm linked references
        if (null != ps.base && null != ps.path) {
          let base = ps.base
          let last
          for (let i = 0; i < 7; i++) { // Heuristically check 7 levels of folders
            potentials.push(P.resolve(base, 'node_modules', ps.path))
            base = P.dirname(base)
            if (last === base) break
            last = base
          }
        }

        if (NONE === ps.kind) {
          potentials.push(...
            buildPotentials(ps, popts, (...s) =>
              P.resolve(s.reduce((a, p) => P.join(a, p)))))
        }

        search.push(...potentials)

        for (let path of potentials) {
          src = read(path)
          if (null != src) {
            ps.full = path
            ps.kind = extKind(path)
            break
          }
        }
      }
    }

    let res: Resolution = {
      ...ps,
      src,
      found: null != src,
      search,
    }

    return res
  }
}

// The real filesystem is read with native path rules, whether it arrives as
// node:fs itself, a copy of it or nothing at all. Any other fs is keyed by
// POSIX paths, where win32 rules would read `//./main.jsonic` as a device
// path, but a POSIX reading cannot see a drive, so a drive path keeps win32.
function pathRules(path: string, disk: boolean): typeof Path {
  return disk ? Path : isDriveAbsolute(path) ? Path.win32 : Path.posix
}

// Compared by method, not by object: a copy or a namespace import of node:fs
// is a different object with the same methods.
function readsDisk(fs: FST): boolean {
  return SystemFs.readFileSync === fs.readFileSync &&
    SystemFs.statSync === fs.statSync
}

function makeResolveFolder(disk: boolean) {
  return function resolvefolder(path: string, fs: FST) {
    if ('string' !== typeof path) {
      return path
    }

    let folder = path
    let pathstats = fs.statSync(path)

    if (pathstats.isFile()) {
      let pathdesc = pathRules(path, disk).parse(path)
      folder = pathdesc.dir
    }

    return folder
  }
}

function load(path: string, fs: FST) {
  try {
    return fs.readFileSync(path).toString()
  }
  catch (e) {
    // NOTE: don't need this, as in all cases, we consider failed
    // reads to indicate non-existence.
  }
}
