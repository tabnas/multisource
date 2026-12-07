/* Copyright (c) 2021-2025 Richard Rodger and other contributors, MIT License */

import { test, describe } from 'node:test'
import assert from 'node:assert'
import NodeFs from 'node:fs'
import NodeModule from 'node:module'
import NodeOs from 'node:os'
import NodePath from 'node:path'

import { memfs } from 'memfs'

import { Tabnas } from '@tabnas/parser'
import { jsonic } from '@tabnas/jsonic'
import { Debug } from '@tabnas/debug'
import {
  MultiSource, MultiSourceOptions, preloadFiles,
  DEFAULT_MAX_DEPTH, DEFAULT_MAX_INCLUDES,
} from '../dist/multisource'
import { makeJavaScriptProcessor } from '../dist/processor/js'
import { makeMemResolver } from '../dist/resolver/mem'
import { makeFileResolver } from '../dist/resolver/file'
import { makePkgResolver } from '../dist/resolver/pkg'
import { Path } from '@tabnas/path'
import { jsonProcessor } from './json-processor'


describe('multisource', () => {
  test('happy', () => {
    const o: MultiSourceOptions = {
      resolver: makeMemResolver({
        'a.jsonic': 'a:1',
        'b.jsc': 'b:2',
        'c.txt': 'CCC',
        'd.json': '{"d":3}',
        // 'e.js': 'module.exports={e:4}',
        'f.jsc': 'f:5',
        'g/index.jsc': 'g:6',
        'h/index.h.jsc': 'h:7',
      }),
      // The plugin ships no JSON source: the application registers one.
      processor: { json: jsonProcessor },
      // processor: {
      //   js: makeJavaScriptProcessor({ evalOnly: true }),
      // },
    }
    const j = new Tabnas().use(jsonic).use(MultiSource, o)

    assert.deepEqual(j.parse('a:@a.jsonic,x:1'), { a: { a: 1 }, x: 1 })
    assert.deepEqual(j.parse('b:@b.jsc,x:1'), { b: { b: 2 }, x: 1 })
    assert.deepEqual(j.parse('c:@c.txt,x:1'), { c: 'CCC', x: 1 })
    assert.deepEqual(j.parse('d:@d.json,x:1'), { d: { d: 3 }, x: 1 })
    // assert.deepEqual(j.parse('e:@e.js,x:1'), { e: { e: 4 }, x: 1 })
    assert.deepEqual(j.parse('f:@f,x:1'), { f: { f: 5 }, x: 1 })
    assert.deepEqual(j.parse('g:@g,x:1'), { g: { g: 6 }, x: 1 })
    assert.deepEqual(j.parse('h:@h,x:1'), { h: { h: 7 }, x: 1 })

    assert.deepEqual(
      j.parse(`
  x:a:@a.jsonic 
  x:b:@b.jsc 
  x:c:@c.txt 
  x:d:@d.json 
  // x:e:@e.js 
  y:1
  `)
    , {
      x: {
        a: {
          a: 1,
        },
        b: {
          b: 2,
        },
        c: 'CCC',
        d: {
          d: 3,
        },
        // e: {
        //   e: 4,
        // },
      },
      y: 1,
    })
  })


  test('pair-val', () => {
    const o: MultiSourceOptions = {
      resolver: makeMemResolver({
        'a.jsonic': 'a:1',
      }),
    }
    const j = new Tabnas().use(jsonic)
      // .use(Debug, { trace: true })
      .use(MultiSource, o)


    assert.deepEqual(j.parse('{x:@a.jsonic}'), { x: { a: 1 } })
    assert.deepEqual(j.parse('x:@a.jsonic'), { x: { a: 1 } })

    assert.deepEqual(j.parse('{x:@a.jsonic y:1}'), { x: { a: 1 }, y: 1 })
    assert.deepEqual(j.parse('x:@a.jsonic y:1'), { x: { a: 1 }, y: 1 })

    assert.deepEqual(j.parse('{z:2 x:@a.jsonic y:1}'), { z: 2, x: { a: 1 }, y: 1 })
    assert.deepEqual(j.parse('z:2 x:@a.jsonic y:1'), { z: 2, x: { a: 1 }, y: 1 })

    assert.deepEqual(j.parse('{x:y:@a.jsonic}'), { x: { y: { a: 1 } } })
    assert.deepEqual(j.parse('x:y:@a.jsonic'), { x: { y: { a: 1 } } })

    assert.deepEqual(j.parse('{x:y:2 @a.jsonic}'), { x: { y: 2 }, a: 1 })
    assert.deepEqual(j.parse('x:y:2 @a.jsonic'), { x: { y: 2 }, a: 1 })

    assert.deepEqual(j.parse('x:2 @a.jsonic'), { x: 2, a: 1 })
  })



  test('implicit', () => {
    const o: MultiSourceOptions = {
      resolver: makeMemResolver({
        'a.jsonic': 'a:1',
        'b.jsonic': 'a:{b:1,c:2}',
        'd.jsonic': 'd:3',
      }),
    }
    const j = new Tabnas().use(jsonic).use(MultiSource, o)

    assert.deepEqual(j.parse('a:@a.jsonic,x:1'), { a: { a: 1 }, x: 1 })
    assert.deepEqual(j.parse('[@a.jsonic,{x:1}]'), [{ a: 1 }, { x: 1 }])

    assert.deepEqual(j.parse('@a.jsonic'), { a: 1 })
    assert.deepEqual(j.parse('b:2 @a.jsonic'), { b: 2, a: 1 })
    assert.deepEqual(j.parse('b:2 @a.jsonic c:3'), { b: 2, a: 1, c: 3 })
    assert.deepEqual(j.parse('@a.jsonic b:2'), { a: 1, b: 2 })

    assert.deepEqual(j.parse('y:@b.jsonic,x:1'), { y: { a: { b: 1, c: 2 } }, x: 1 })
    assert.deepEqual(j.parse('@b.jsonic'), { a: { b: 1, c: 2 } })
    assert.deepEqual(j.parse('x:2 @b.jsonic'), { x: 2, a: { b: 1, c: 2 } })
    assert.deepEqual(j.parse('x:2 @b.jsonic y:3'), { x: 2, a: { b: 1, c: 2 }, y: 3 })
    assert.deepEqual(j.parse('@b.jsonic y:2'), { a: { b: 1, c: 2 }, y: 2 })

    assert.deepEqual(j.parse('a:{d:3} @b.jsonic'), { a: { b: 1, c: 2, d: 3 } })
    assert.deepEqual(j.parse('a:{d:3} @b.jsonic y:2'), {
      a: { b: 1, c: 2, d: 3 },
      y: 2,
    })

    assert.deepEqual(j.parse('a:{d:3} @b.jsonic a:{d:4,f:5}'), {
      a: { b: 1, c: 2, d: 4, f: 5 },
    })
    assert.deepEqual(j.parse('@b.jsonic a:{d:4,f:5}'), {
      a: { b: 1, c: 2, d: 4, f: 5 },
    })

    assert.deepEqual(j.parse('a:{d:3} @b.jsonic a:{d:4,f:5} z:1'), {
      a: { b: 1, c: 2, d: 4, f: 5 },
      z: 1,
    })
    assert.deepEqual(j.parse('@b.jsonic a:{d:4,f:5} z:1'), {
      a: { b: 1, c: 2, d: 4, f: 5 },
      z: 1,
    })

    assert.deepEqual(j.parse('@a.jsonic @d.jsonic'), {
      a: 1,
      d: 3,
    })

    assert.deepEqual(j.parse('x:11 @a.jsonic @d.jsonic'), {
      x: 11,
      a: 1,
      d: 3,
    })
    assert.deepEqual(j.parse('@a.jsonic x:11 @d.jsonic'), {
      x: 11,
      a: 1,
      d: 3,
    })

    assert.deepEqual(j.parse('x:{} @a.jsonic @d.jsonic'), {
      x: {},
      a: 1,
      d: 3,
    })
    assert.deepEqual(j.parse('x:y:{} @a.jsonic @d.jsonic'), {
      x: { y: {} },
      a: 1,
      d: 3,
    })

  })

  test('deps', () => {
    const o: MultiSourceOptions = {
      resolver: makeMemResolver({
        'a.jsc': 'a:1,b:@b.jsc,x:99',
        'b.jsc': 'b:2,c:@c',
        'c/index.jsc': 'c:3',
      }),
    }
    const j = new Tabnas().use(jsonic).use(MultiSource, o)

    assert.deepEqual(j.parse('@a'), { a: 1, b: { b: 2, c: { c: 3 } }, x: 99 })

    assert.deepEqual(j.parse('@a', {}), { a: 1, b: { b: 2, c: { c: 3 } }, x: 99 })
    assert.deepEqual(j.parse('@a', { x: 1 }), { a: 1, b: { b: 2, c: { c: 3 } }, x: 99 })
    assert.deepEqual(j.parse('@a', { multisource: { path: undefined } }), {
      a: 1,
      b: { b: 2, c: { c: 3 } },
      x: 99,
    })
  })


  test('error-basic', () => {
    const o: MultiSourceOptions = {
      resolver: makeMemResolver({}),
    }
    const j = new Tabnas().use(jsonic).use(MultiSource, o)

    // j.parse('x:@a')
    assert.throws(() => j.parse('x:@a'), /multisource_not_found.*:1:3/s)

    assert.throws(() => j.parse('x:@a', { fileName: 'foo' }), /foo:1:3/s)
  })


  test('error-file', () => {
    const o: MultiSourceOptions = {
      resolver: makeFileResolver(),
    }
    const j = new Tabnas().use(jsonic).use(MultiSource, o)

    assert.throws(() =>
      j.parse('@../test/e02.jsonic', { multisource: { path: __dirname } })
    , /e02\.jsonic:2:3/)

    let deps = {}
    try {
      j.parse('@../test/e01.jsonic', { multisource: { path: __dirname, deps } })
    }
    catch (e: any) {
      // console.log(e)
      // console.dir(e.meta.multisource, { depth: null })
      assert.match(e.message, /e02\.jsonic:2:3/)
      assert.match(e.meta.multisource.path, /e02\.jsonic/)
      assert.match(e.meta.multisource.parents[1], /e01\.jsonic/)
    }
  })


  test('basic-file', () => {
    let j0 = new Tabnas().use(jsonic).use(MultiSource, {
      resolver: makeFileResolver(),
    })

    let deps = {}
    assert.deepEqual(
      j0.parse('a:1,b:@"../test/t01.jsonic"', { multisource: { path: __dirname, deps } })
    , { a: 1, b: { c: 2 } })
    // console.dir(deps, { depth: null })

    assert.deepEqual(
      j0.parse('a:1,b:@"../test/t01.jsonic"', { multisource: { path: __dirname } })
    , { a: 1, b: { c: 2 } })


    assert.deepEqual(
      j0.parse('@"../test/t01.jsonic"', { multisource: { path: __dirname } })
    , { c: 2 })

    assert.deepEqual(
      j0.parse('a:1,@"../test/t01.jsonic"', { multisource: { path: __dirname } })
    , { a: 1, c: 2 })

    assert.deepEqual(
      j0.parse('@"../test/t01.jsonic",a:1', { multisource: { path: __dirname } })
    , { a: 1, c: 2 })

    assert.deepEqual(
      j0.parse('a:1,@"../test/t01.jsonic",b:2', { multisource: { path: __dirname } })
    , { a: 1, c: 2, b: 2 })

    assert.deepEqual(
      j0.parse('a:1,@"../test/t01.jsonic",b:2,@"../test/t01.jsonic",',
        { multisource: { path: __dirname } })
    , { a: 1, c: 2, b: 2 })


    assert.throws(() => j0.parse('a:1,b:@"../test/t01.jsonic"', { multisource: {} }), 
      /not found/,
    )

    assert.throws(() => j0.parse('a:1,b:@"../test/t01.jsonic"', {}), /not found/)

    assert.throws(() => j0.parse('a:1,b:@"../test/t01.jsonic"'), /not found/)

    deps = {}
    assert.deepEqual(
      j0.parse('a:1,b:@"../test/t02.jsonic",c:3', {
        multisource: { path: __dirname, deps },
      })
    , { a: 1, b: { d: 2, e: { f: 4 }, g: 9 }, c: 3 })
  })


  test('json-source-is-the-applications', () => {
    // multisource ships no JSON parser: with no processor registered for
    // the `json` kind, a `.json` source is its raw text, as any kind without
    // a processor is. Registering one makes it a value.
    const resolver = makeMemResolver({ 'd.json': '{"d":3}' })

    const plain = new Tabnas().use(jsonic).use(MultiSource, { resolver })
    assert.deepEqual(plain.parse('x:@d.json'), { x: '{"d":3}' })

    const withJson = new Tabnas().use(jsonic).use(MultiSource, {
      resolver,
      processor: { json: jsonProcessor },
    })
    assert.deepEqual(withJson.parse('x:@d.json'), { x: { d: 3 } })
  })


  test('file-kind', () => {
    let j0 = new Tabnas().use(jsonic).use(MultiSource, {
      resolver: makeFileResolver(),
      processor: { json: jsonProcessor, js: makeJavaScriptProcessor() },
    })

    let deps = {}
    assert.deepEqual(
      j0.parse('a:1,b:@"../test/k01.jsonic"', { multisource: { path: __dirname, deps } })
    , { a: 1, b: { c: 2 } })
    // console.dir(deps, { depth: null })

    deps = {}
    assert.deepEqual(
      j0.parse('a:1,d:@"../test/k02.js"', { multisource: { path: __dirname, deps } })
    , { a: 1, d: { e: 3 } })

    deps = {}
    assert.deepEqual(
      j0.parse('a:1,f:@"../test/k03.json"', { multisource: { path: __dirname, deps } })
    , { a: 1, f: { g: 4 } })

    deps = {}
    assert.deepEqual(
      j0.parse('a:1,b:@"../test/k01.jsonic",d:@"../test/k02.js",f:@"../test/k03.json"', {
        multisource: { path: __dirname, deps },
      })
    , { a: 1, b: { c: 2 }, d: { e: 3 }, f: { g: 4 } })

    deps = {}
    assert.deepEqual(
      j0.parse('@"../test/k04.jsc"', { multisource: { path: __dirname, deps } })
    , { a: 1, b: { c: 2 }, d: { e: 3 }, f: { g: 4 } })
  })


  test('custom-ext', () => {
    let j0 = new Tabnas().use(jsonic).use(MultiSource, {
      resolver: makeFileResolver(),
      processor: {
        foo: 'jsonic'
      }
    })

    let deps = {}
    assert.deepEqual(
      j0.parse('@"../test/t04.foo"', { multisource: { path: __dirname, deps } })
    , { a: 1 })
  })


  test('path', () => {
    const o: MultiSourceOptions = {
      resolver: makeMemResolver({
        'x.jsonic': 'x:y:1',
      }),
      // processor: {
      //   js: makeJavaScriptProcessor({ evalOnly: true }),
      // },
    }
    const j = new Tabnas().use(jsonic)
      .use(MultiSource, o)
      .use(Path as any)
      .use((tn) => {
        tn.rule('val', (rs) => {
          rs.ac(false, (r) => {
            if ('object' === typeof r.node) {
              r.node.$ = `${r.k.path}`
            }
          })
        })
      })

    assert.deepEqual(j.parse('a:b:@"x.jsonic"'), {
      $: '',
      a: {
        $: 'a',
        b: {
          $: 'a,b',
          x: {
            $: 'a,b,x',
            y: 1,
          },
        },
      },
    })
  })


  test('memfs', () => {
    const j0 = new Tabnas().use(jsonic)
      .use(MultiSource, {
        resolver: makeFileResolver()
      })

    const { fs, vol } = memfs({
      'b.jsonic': '2',
      node_modules: {
        foo: {
          'c.jsonic': '3'
        }
      }
    })

    //      ; (fs as any).ISMEM = true

    assert.deepEqual(j0.parse('a:1 b:@"/b.jsonic"', { fs }), {
      a: 1, b: 2
    })

    assert.deepEqual(j0.parse('a:1 b:@"b.jsonic"', { fs, multisource: { path: '/' } }), {
      a: 1, b: 2
    })


    const j1 = new Tabnas().use(jsonic)
      .use(MultiSource, {
        resolver: makePkgResolver({ require })
      })

    assert.deepEqual(j1.parse('a:1 c:@"jsonic-multisource-pkg-test/zed.jsonic"',
      { fs, multisource: { path: '/' } }), {
        a: 1, c: { zed: 99 }
      })

    // TODO: implement require over virtual fs
    // assert.deepEqual(j1.parse('a:1 c:@"foo/c.jsonic"', { fs, multisource: { path: '/' } }), {
    //   a: 1, c: 3
    // })
  })


  // A dot in a FOLDER name must not suppress the implicit-extension / index
  // search for an extensionless reference: `my.app/conf` has no extension —
  // the folder does. The kind is the extension of the LAST path segment only
  // (extKind). Mirrors go/fs_test.go TestFileResolverFSDottedFolder; the
  // shared fixture test/spec/implicit.tsv pins the same rule for the mem
  // resolver.
  test('file-dotted-folder', () => {
    const j0 = new Tabnas().use(jsonic)
      .use(MultiSource, {
        resolver: makeFileResolver()
      })

    const { fs } = memfs({
      'my.app': {
        'conf.jsonic': 'c:1',
        'plain.txt': 'RAW',
        'nest.jsonic': 'n:@"conf.jsonic"',
        mod: {
          'index.jsonic': 'm:2'
        },
      }
    })

    // implicit extension under a dotted folder
    assert.deepEqual(j0.parse('x:@"/my.app/conf"', { fs }), { x: { c: 1 } })

    // folder index file under a dotted folder
    assert.deepEqual(j0.parse('x:@"/my.app/mod"', { fs }), { x: { m: 2 } })

    // an unknown extension is still the raw string
    assert.deepEqual(j0.parse('x:@"/my.app/plain.txt"', { fs }), { x: 'RAW' })

    // a relative reference inside a source under a dotted folder
    assert.deepEqual(j0.parse('x:@"/my.app/nest"', { fs }),
      { x: { n: { c: 1 } } })
  })


  test('pkg-require-array', () => {
    const j1 = new Tabnas().use(jsonic)
      .use(MultiSource, {
        resolver: makePkgResolver({
          require: [__dirname + '/..']
        })
      })

    assert.deepEqual(j1.parse('a:1 c:@"jsonic-multisource-pkg-test/zed.jsonic"',
      { multisource: { path: '/' } }), { a: 1, c: { zed: 99 } })
  })


  test('pkg-require-string', () => {
    const j1 = new Tabnas().use(jsonic)
      .use(MultiSource, {
        resolver: makePkgResolver({
          require: __dirname + '/..'
        })
      })

    assert.deepEqual(j1.parse('a:1 c:@"jsonic-multisource-pkg-test/zed.jsonic"',
      { multisource: { path: '/' } }), { a: 1, c: { zed: 99 } })
  })


  test('pkg-virtual-fs-fallback', () => {
    const { fs } = memfs({
      'data.jsonic': 'data:42',
    })

    const j1 = new Tabnas().use(jsonic)
      .use(MultiSource, {
        resolver: makePkgResolver({ require })
      })

    assert.deepEqual(j1.parse('a:1 d:@"/data.jsonic"',
      { fs, multisource: { path: '/' } }), { a: 1, d: { data: 42 } })
  })


  test('pkg-no-path', () => {
    const j1 = new Tabnas().use(jsonic)
      .use(MultiSource, {
        resolver: makePkgResolver({ require }),
        processor: { js: makeJavaScriptProcessor() },
      })

    assert.deepEqual(j1.parse('z:@"jsonic-multisource-pkg-test"'), { z: 11 })
  })


  test('pkg-resolvefolder-file', () => {
    const j1 = new Tabnas().use(jsonic)
      .use(MultiSource, {
        resolver: makePkgResolver({ require })
      })

    // multisource path is a file, not a directory - tests resolvefolder isFile branch
    const filePath = __dirname + '/../package.json'
    assert.deepEqual(j1.parse('z:@"jsonic-multisource-pkg-test/zed.jsonic"',
      { multisource: { path: filePath } }), { z: { zed: 99 } })
  })


  test('pkg-fs-error', () => {
    const brokenFs: any = {
      existsSync: () => { throw new Error('broken') },
      readFileSync: () => Buffer.from(''),
      statSync: () => ({ isFile: () => false }),
    }

    const j1 = new Tabnas().use(jsonic)
      .use(MultiSource, {
        resolver: makePkgResolver({ require })
      })

    assert.throws(() => j1.parse('x:@"/nonexistent.jsonic"',
      { fs: brokenFs, multisource: { path: '/' } }), /not_found/)
  })


  test('pkg-load-failure', () => {
    const errorFs: any = {
      existsSync: (p: string) => p.endsWith('/data.jsonic'),
      readFileSync: () => { throw new Error('read error') },
      statSync: () => ({ isFile: () => false }),
    }

    const j1 = new Tabnas().use(jsonic)
      .use(MultiSource, {
        resolver: makePkgResolver({ require })
      })

    // existsSync returns true but readFileSync throws - covers load catch
    assert.throws(() => j1.parse('x:@"/data.jsonic"',
      { fs: errorFs, multisource: { path: '/' } }), /not_found/)
  })


  test('pkg-node-modules-walk', () => {
    const j1 = new Tabnas().use(jsonic)
      .use(MultiSource, {
        resolver: makePkgResolver({
          require: ['/nonexistent']
        })
      })

    // Initial require.resolve fails with bad paths,
    // then node_modules walk (no virtual fs) finds the package
    assert.deepEqual(j1.parse('z:@"jsonic-multisource-pkg-test/zed.jsonic"',
      { multisource: { path: process.cwd() } }), { z: { zed: 99 } })
  })


  test('file-implicit', () => {
    let j0 = new Tabnas().use(jsonic).use(MultiSource, {
      resolver: makeFileResolver(),
    })

    // File without extension - found via implicit extension and potentials loop
    assert.deepEqual(
      j0.parse('a:1,b:@"t01"',
        { multisource: { path: process.cwd() + '/test' } })
    , { a: 1, b: { c: 2 } })
  })


  test('file-pathfinder', () => {
    let j0 = new Tabnas().use(jsonic).use(MultiSource, {
      resolver: makeFileResolver((spec: any) => {
        return '../test/' + spec
      }),
    })

    assert.deepEqual(
      j0.parse('b:@"t01.jsonic"', { multisource: { path: __dirname } })
    , { b: { c: 2 } })
  })


  test('spec-object', () => {
    const o: MultiSourceOptions = {
      resolver: makeMemResolver({
        'a.jsonic': 'a:1',
      }),
    }
    const j = new Tabnas().use(jsonic).use(MultiSource, o)

    // spec as object with path property - covers resolvePathSpec spec.path branch
    assert.deepEqual(j.parse('x:@{path:"a.jsonic"}'), { x: { a: 1 } })
  })


  test('merge', () => {
    const o: MultiSourceOptions = {
      resolver: makeMemResolver({
        'a.jsonic': 'a:1',
      }),
    }
    const j = new Tabnas().use(jsonic)
      .use(MultiSource, o)

    j.options({
      map: {
        merge: (prev: any, curr: any) => Object.assign({}, prev, curr)
      }
    })

    assert.deepEqual(j.parse('x:2 @a.jsonic'), { x: 2, a: 1 })
  })


  test('assign', () => {
    const o: MultiSourceOptions = {
      resolver: makeMemResolver({
        'a.jsonic': 'a:1',
      }),
    }
    const j = new Tabnas().use(jsonic)
      .use(MultiSource, o)

    j.options({
      map: {
        extend: false as any
      }
    })

    assert.deepEqual(j.parse('x:2 @a.jsonic'), { x: 2, a: 1 })
  })


  test('js-default-export', () => {
    let j0 = new Tabnas().use(jsonic).use(MultiSource, {
      resolver: makeFileResolver(),
      processor: { js: makeJavaScriptProcessor() },
    })

    // JS module with exports.default - tests the out.default branch in js.ts
    let deps = {}
    assert.deepEqual(
      j0.parse('a:1,d:@"../test/k05.js"', { multisource: { path: __dirname, deps } })
    , { a: 1, d: { f: 5 } })
  })


  // A .js source is text unless the application registers the processor
  // that runs it, and .js is not an implicit extension.
  test('js-is-text-by-default', () => {
    const j = new Tabnas().use(jsonic).use(MultiSource, {
      resolver: makeFileResolver(),
    })
    const meta = { multisource: { path: __dirname } }

    assert.deepEqual(j.parse('d:@"../test/k02.js"', meta),
      { d: NodeFs.readFileSync(NodePath.join(__dirname, '../test/k02.js'), 'utf8') })
    assert.throws(() => j.parse('d:@"../test/k02"', meta),
      (e: any) => 'multisource_not_found' === e.code)
  })


  test('depth-limit', () => {
    const chain = (n: number) => {
      const files: Record<string, string> = {}
      for (let i = 0; i < n; i++) files[`c${i}.jsonic`] = `@"c${i + 1}.jsonic"`
      files[`c${n}.jsonic`] = 'end:1'
      return files
    }
    const parser = (files: Record<string, string>, opts: object = {}) =>
      new Tabnas().use(jsonic).use(MultiSource, {
        resolver: makeMemResolver(files), ...opts,
      })

    assert.equal(DEFAULT_MAX_DEPTH, 64)

    // 64 sources may nest; the 65th is refused, naming it.
    assert.deepEqual(parser(chain(63)).parse('@"c0.jsonic"'), { end: 1 })
    assert.throws(() => parser(chain(64)).parse('@"c0.jsonic"'),
      (e: any) => 'multisource_depth' === e.code &&
        e.message.includes('c64.jsonic'))

    assert.deepEqual(parser(chain(70), { maxDepth: 100 }).parse('@"c0.jsonic"'),
      { end: 1 })
    assert.throws(() => parser(chain(3), { maxDepth: 3 }).parse('@"c0.jsonic"'),
      (e: any) => 'multisource_depth' === e.code)

    // Zero, a negative or a non-number is the default.
    for (const maxDepth of [0, -1, NaN, 'x']) {
      assert.throws(() => parser(chain(64), { maxDepth }).parse('@"c0.jsonic"'),
        (e: any) => 'multisource_depth' === e.code)
    }
  })


  // Each level references the next twice: 2^22 loads without a limit.
  test('includes-limit', () => {
    const bomb: Record<string, string> = { 'l21.jsonic': 'x:1' }
    for (let i = 0; i < 21; i++) {
      bomb[`l${i}.jsonic`] = `a:@"l${i + 1}.jsonic",b:@"l${i + 1}.jsonic"`
    }
    const parser = (files: Record<string, string>, opts: object = {}) =>
      new Tabnas().use(jsonic).use(MultiSource, {
        resolver: makeMemResolver(files), ...opts,
      })

    assert.equal(DEFAULT_MAX_INCLUDES, 10000)

    const start = Date.now()
    assert.throws(() => parser(bomb).parse('@"l0.jsonic"'),
      (e: any) => 'multisource_includes' === e.code &&
        e.message.includes('l20.jsonic'))
    assert.ok(Date.now() - start < 30000)

    // The count is per top-level parse, across siblings and nesting.
    const two = { 'a.jsonic': 'x:@"b.jsonic",y:@"b.jsonic"', 'b.jsonic': 'z:1' }
    assert.deepEqual(parser(two, { maxIncludes: 3 }).parse('@"a.jsonic"'),
      { x: { z: 1 }, y: { z: 1 } })
    assert.throws(() => parser(two, { maxIncludes: 2 }).parse('@"a.jsonic"'),
      (e: any) => 'multisource_includes' === e.code)
    assert.throws(() => parser(two, { maxIncludes: 1 }).parse('p:@"b.jsonic",q:@"b.jsonic"'),
      (e: any) => 'multisource_includes' === e.code)

    // Each top-level parse starts again from zero.
    const j = parser(two, { maxIncludes: 3 })
    for (let i = 0; i < 3; i++) {
      assert.deepEqual(j.parse('@"a.jsonic"'), { x: { z: 1 }, y: { z: 1 } })
    }
  })


  test('file-root', () => {
    const tmp = NodeFs.realpathSync(
      NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), 'ms-root-')))
    try {
      const root = NodePath.join(tmp, 'root')
      NodeFs.mkdirSync(NodePath.join(root, 'sub'), { recursive: true })
      NodeFs.mkdirSync(NodePath.join(tmp, 'rootx'))
      NodeFs.writeFileSync(NodePath.join(root, 'inside.jsonic'), 'a:1')
      NodeFs.writeFileSync(NodePath.join(root, 'sub', 'ref.jsonic'),
        'b:@"../inside.jsonic"')
      NodeFs.writeFileSync(NodePath.join(tmp, 'outside.jsonic'), 'secret:1')
      NodeFs.writeFileSync(NodePath.join(tmp, 'rootx', 'x.jsonic'), 'x:1')

      const confined = new Tabnas().use(jsonic).use(MultiSource, {
        resolver: makeFileResolver({ root }),
      })
      const open = new Tabnas().use(jsonic).use(MultiSource, {
        resolver: makeFileResolver(),
      })
      const meta = { multisource: { path: root } }
      const refused = (src: string) => assert.throws(
        () => confined.parse(src, meta),
        (e: any) => 'multisource_not_found' === e.code, src)

      assert.deepEqual(confined.parse('@"inside.jsonic"', meta), { a: 1 })
      assert.deepEqual(confined.parse('@"sub/ref.jsonic"', meta), { b: { a: 1 } })
      assert.deepEqual(open.parse('@"../outside.jsonic"', meta), { secret: 1 })

      refused('@"../outside.jsonic"')
      refused('@"../missing.jsonic"')
      refused('@"../outside"')
      refused(JSON.stringify(NodePath.join(tmp, 'outside.jsonic')).replace(/^/, '@'))
      refused('@"../rootx/x.jsonic"')

      // A relative root names the directory a relative reference would.
      const cwd = process.cwd()
      try {
        process.chdir(tmp)
        const relative = new Tabnas().use(jsonic).use(MultiSource, {
          resolver: makeFileResolver({ root: 'root' }),
        })
        assert.deepEqual(relative.parse('@"inside.jsonic"', meta), { a: 1 })
        assert.throws(() => relative.parse('@"../outside.jsonic"', meta),
          (e: any) => 'multisource_not_found' === e.code)
      }
      finally {
        process.chdir(cwd)
      }

      // A preloaded path outside the root is refused like any other.
      const preloaded = new Tabnas().use(jsonic).use(MultiSource, {
        resolver: makeFileResolver({
          root, preload: { [NodePath.join(tmp, 'outside.jsonic')]: 'p:1' },
        }),
      })
      assert.throws(() => preloaded.parse('@"../outside.jsonic"', meta),
        (e: any) => 'multisource_not_found' === e.code)

      // Links are judged by where they point. Skipped where the platform
      // refuses to create them.
      try {
        NodeFs.symlinkSync(NodePath.join(tmp, 'outside.jsonic'),
          NodePath.join(root, 'link.jsonic'))
        NodeFs.symlinkSync(NodePath.join(tmp, 'nothere.jsonic'),
          NodePath.join(root, 'dangle.jsonic'))
        NodeFs.symlinkSync(tmp, NodePath.join(root, 'up'), 'dir')
        NodeFs.symlinkSync(NodePath.join(root, 'inside.jsonic'),
          NodePath.join(root, 'alias.jsonic'))
      }
      catch (e: any) {
        if ('EPERM' === e.code || 'EACCES' === e.code) return
        throw e
      }
      refused('@"link.jsonic"')
      refused('@"dangle.jsonic"')
      refused('@"up/outside.jsonic"')
      assert.deepEqual(confined.parse('@"alias.jsonic"', meta), { a: 1 })
    }
    finally {
      NodeFs.rmSync(tmp, { recursive: true, force: true })
    }
  })


  test('file-root-injected-fs', () => {
    const { fs } = memfs({
      '/r/a.jsonic': 'a:1',
      '/r/b.jsonic': '@"../o/c.jsonic"',
      '/o/c.jsonic': 'c:1',
    })
    const j = new Tabnas().use(jsonic).use(MultiSource, {
      resolver: makeFileResolver({ root: '/r' }),
    })
    const meta = { fs, multisource: { path: '/r' } }

    assert.deepEqual(j.parse('@"a.jsonic"', meta), { a: 1 })
    assert.throws(() => j.parse('@"/o/c.jsonic"', meta),
      (e: any) => 'multisource_not_found' === e.code)
    assert.throws(() => j.parse('@"b.jsonic"', meta),
      (e: any) => 'multisource_not_found' === e.code)
  })


  test('pkg-root', () => {
    const tmp = NodeFs.realpathSync(
      NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), 'ms-pkg-root-')))
    try {
      const pkg = NodePath.join(tmp, 'node_modules', 'confined-pkg')
      NodeFs.mkdirSync(pkg, { recursive: true })
      NodeFs.writeFileSync(NodePath.join(pkg, 'conf.jsonic'), 'k:1')
      const app = NodePath.join(tmp, 'app')
      NodeFs.mkdirSync(app)

      const parse = (root: string) => new Tabnas().use(jsonic).use(MultiSource, {
        resolver: makePkgResolver({ require: [app], root }),
      }).parse('@"confined-pkg/conf.jsonic"')

      assert.deepEqual(parse(tmp), { k: 1 })
      assert.throws(() => parse(app),
        (e: any) => 'multisource_not_found' === e.code)
    }
    finally {
      NodeFs.rmSync(tmp, { recursive: true, force: true })
    }
  })


  test('jsonic-null-src', () => {
    const o: MultiSourceOptions = {
      resolver: (_spec: any, _popts: any, _rule: any, _ctx: any) => ({
        kind: 'jsonic',
        abs: false,
        found: true,
        src: undefined,
        full: undefined,
      }),
    }
    const j = new Tabnas().use(jsonic).use(MultiSource, o)

    // Covers the null src/full guard in jsonic processor
    assert.deepEqual(j.parse('x:@"foo"'), { x: null })
  })


  test('preload-basic', () => {
    const Fs = require('node:fs')
    const Path = require('node:path')

    // Use the existing test fixtures
    const testDir = Path.resolve(__dirname, '..', 'test')

    const filemap = preloadFiles({
      folders: [testDir],
      ext: ['.jsonic'],
    })

    // Should have loaded the test .jsonic files
    const keys = Object.keys(filemap)
    assert.ok(keys.length > 0, 'preloadFiles should find .jsonic files')

    // Check a known file is loaded
    const t01Path = Path.resolve(testDir, 't01.jsonic')
    assert.ok(filemap[t01Path], 't01.jsonic should be preloaded')
    assert.strictEqual(filemap[t01Path], Fs.readFileSync(t01Path).toString())
  })


  test('preload-extensions', () => {
    const Path = require('node:path')
    const testDir = Path.resolve(__dirname, '..', 'test')

    // Default extensions: .jsonic, .json
    const defaultMap = preloadFiles({ folders: [testDir] })
    const defaultKeys = Object.keys(defaultMap)
    assert.ok(defaultKeys.some(k => k.endsWith('.jsonic')))
    assert.ok(defaultKeys.some(k => k.endsWith('.json')))
    assert.ok(!defaultKeys.some(k => k.endsWith('.js')))

    // Custom extensions
    const jsMap = preloadFiles({ folders: [testDir], ext: ['.js'] })
    const jsKeys = Object.keys(jsMap)
    assert.ok(jsKeys.some(k => k.endsWith('.js')))
    assert.ok(!jsKeys.some(k => k.endsWith('.jsonic')))
  })


  test('preload-recursive', () => {
    const Path = require('node:path')
    const testDir = Path.resolve(__dirname, '..', 'test')

    // Non-recursive (default): should not find files in f01/
    const flatMap = preloadFiles({ folders: [testDir], ext: ['.jsonic'] })
    const flatKeys = Object.keys(flatMap)
    assert.ok(!flatKeys.some(k => k.includes('f01')),
      'non-recursive should not descend into f01/')

    // Recursive: should find files in f01/
    const deepMap = preloadFiles({
      folders: [testDir],
      ext: ['.jsonic'],
      recursive: true,
    })
    const deepKeys = Object.keys(deepMap)
    assert.ok(deepKeys.some(k => k.includes('f01')),
      'recursive should find files in f01/')
  })


  test('preload-file-resolver', () => {
    const Path = require('node:path')
    const testDir = Path.resolve(__dirname, '..', 'test')

    // Preload all .jsonic files
    const filemap = preloadFiles({
      folders: [testDir],
      ext: ['.jsonic'],
      recursive: true,
    })

    // Create a file resolver with preloaded files
    const o: MultiSourceOptions = {
      resolver: makeFileResolver({ preload: filemap }),
      path: testDir,
    }
    const j = new Tabnas().use(jsonic).use(MultiSource, o)

    const result = j.parse('@"t01.jsonic"')
    assert.deepEqual(result, { c: 2 })
  })


  test('preload-multiple-folders', () => {
    const Path = require('node:path')
    const testDir = Path.resolve(__dirname, '..', 'test')
    const f01Dir = Path.resolve(testDir, 'f01')

    // Scan root (non-recursive) and f01 separately
    const rootOnly = preloadFiles({ folders: [testDir], ext: ['.jsonic'] })
    const f01Only = preloadFiles({ folders: [f01Dir], ext: ['.jsonic'] })

    assert.ok(Object.keys(rootOnly).length > 0, 'should have files from test root')
    assert.ok(Object.keys(f01Only).length > 0, 'should have files from f01/')

    // Combined scan should have files from both
    const combined = preloadFiles({
      folders: [testDir, f01Dir],
      ext: ['.jsonic'],
    })
    const combinedKeys = Object.keys(combined)
    assert.ok(combinedKeys.length >= Object.keys(rootOnly).length)
    assert.ok(combinedKeys.length >= Object.keys(f01Only).length)
  })


  test('preload-missing-folder', () => {
    // Should not throw for non-existent folders
    const filemap = preloadFiles({
      folders: ['/nonexistent/folder/path'],
    })
    assert.deepEqual(filemap, {})
  })


  // --- Ported from @jsonic/multisource (upstream resolver bug fixes) ---

  test('nested-relative-dirs', () => {
    // A relative reference *inside* a loaded file resolves against that file's
    // own directory (main -> sub/child -> sub/grand), across directories.
    const { fs } = memfs({
      'main.jsonic': '{top:1, child:@"./sub/child.jsonic"}',
      sub: {
        'child.jsonic': '{mid:2, grand:@"./grand.jsonic"}',
        'grand.jsonic': '{v:99}',
      },
    })

    const j = new Tabnas().use(jsonic).use(MultiSource, { resolver: makeFileResolver() })

    assert.deepEqual(
      j.parse('@"./main.jsonic"', { fs, multisource: { path: '/' } }),
      { top: 1, child: { mid: 2, grand: { v: 99 } } }
    )
  })


  test('nested-relative-sibling-dirs', () => {
    // Two references loaded from the same parent each resolve their own
    // relative reference against their own directory. Both children load
    // "./inner.jsonic" but from different directories, so they pick up
    // different files — proving the base is tracked per-source and a sibling
    // load is unaffected.
    const { fs } = memfs({
      'main.jsonic': '{a:@"./aa/a.jsonic", b:@"./bb/b.jsonic"}',
      aa: {
        'a.jsonic': '{x:@"./inner.jsonic"}',
        'inner.jsonic': '{n:11}',
      },
      bb: {
        'b.jsonic': '{y:@"./inner.jsonic"}',
        'inner.jsonic': '{n:22}',
      },
    })

    const j = new Tabnas().use(jsonic).use(MultiSource, { resolver: makeFileResolver() })

    assert.deepEqual(
      j.parse('@"./main.jsonic"', { fs, multisource: { path: '/' } }),
      { a: { x: { n: 11 } }, b: { y: { n: 22 } } }
    )
  })


  // The real filesystem keeps native path rules when it is injected, as
  // itself or as a copy, which is how a host hands it on. Paths are built
  // with node:path, so on Windows they are drive paths with backslashes.
  test('file-real-fs-injected', () => {
    const root = NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), 'ms-real-fs-'))
    try {
      const model = NodePath.join(root, '.sdk', 'model')
      NodeFs.mkdirSync(NodePath.join(model, 'api'), { recursive: true })
      const sdk = NodePath.join(model, 'sdk.jsonic')
      NodeFs.writeFileSync(sdk, '@"./api/info.jsonic" name:demo')
      NodeFs.writeFileSync(NodePath.join(model, 'api', 'info.jsonic'),
        'title:Demo')

      const j = new Tabnas().use(jsonic)
        .use(MultiSource, { resolver: makeFileResolver() })
      const src = NodeFs.readFileSync(sdk, 'utf8')

      for (const fs of [undefined, NodeFs, { ...NodeFs }]) {
        assert.deepEqual(j.parse(src, { fs, multisource: { path: sdk } }),
          { title: 'Demo', name: 'demo' })
      }
    }
    finally {
      NodeFs.rmSync(root, { recursive: true, force: true })
    }
  })


  // The same, as Windows reads it: the resolver is loaded with path.win32 as
  // node:path and a disk keyed by win32 paths as node:fs.
  test('file-real-fs-injected-win32', () => {
    const sdk = 'C:\\proj\\.sdk\\model\\sdk.jsonic'
    const info = 'C:\\proj\\.sdk\\model\\api\\info.jsonic'
    const disk = win32Disk({ [sdk]: '@"./api/info.jsonic"', [info]: 'title:Demo' })
    const resolver = win32FileResolver(disk)()

    for (const fs of [disk, { ...disk }]) {
      const res = resolver('./api/info.jsonic' as any, { path: sdk } as any,
        null as any, { meta: { fs, multisource: { path: sdk } } } as any, null as any)
      assert.ok(res.found, 'searched: ' + res.search?.join(', '))
      assert.equal(res.full, info)
    }
  })


  // A virtual fs keeps POSIX rules on Windows, where win32 rules would read
  // `//./main.jsonic` as a device path.
  test('file-virtual-fs-posix-on-win32', () => {
    const resolver = win32FileResolver(win32Disk({}))()
    const files: Record<string, string> = { '/main.jsonic': 'x:1' }
    const fs = {
      statSync: (p: string) => ({ isFile: () => null != files[p] }),
      readFileSync: (p: string) => {
        if (null != files[p]) return files[p]
        throw Object.assign(new Error('ENOENT: ' + p), { code: 'ENOENT' })
      },
    }

    const res = resolver('./main.jsonic' as any, { path: '/' } as any,
      null as any, { meta: { fs, multisource: { path: '/' } } } as any, null as any)
    assert.ok(res.found, 'searched: ' + res.search?.join(', '))
    assert.equal(res.full, '/main.jsonic')
  })


  // A drive path in a virtual fs is read with win32 rules on any platform,
  // as the base of a relative reference and as an absolute reference.
  test('file-virtual-fs-drive', () => {
    const files: Record<string, string> = {
      'C:\\proj\\model\\sdk.jsonic': 'a:@"./api/info.jsonic"',
      'C:\\proj\\model\\api\\info.jsonic': 'title:Demo',
      'D:\\shared\\base.jsonic': 'b:2',
      '/posix/main.jsonic': 'c:@"D:\\\\shared\\\\base.jsonic"',
    }
    const fs = {
      statSync: (p: string) => ({ isFile: () => null != files[p] }),
      readFileSync: (p: string) => {
        if (null != files[p]) return files[p]
        throw Object.assign(new Error('ENOENT: ' + p), { code: 'ENOENT' })
      },
    }
    const j = new Tabnas().use(jsonic)
      .use(MultiSource, { resolver: makeFileResolver() })

    assert.deepEqual(
      j.parse('@"sdk.jsonic"', { fs, multisource: { path: 'C:\\proj\\model' } }),
      { a: { title: 'Demo' } })

    assert.deepEqual(
      j.parse('@"main.jsonic"', { fs, multisource: { path: '/posix' } }),
      { c: { b: 2 } })
  })


  test('pkg-relative-ref', () => {
    const Path = require('node:path')
    const j1 = new Tabnas().use(jsonic).use(MultiSource, {
      resolver: makePkgResolver({ require })
    })

    // A relative reference (./x) is resolved against the containing source's
    // directory, not treated as a node_modules package name. The reference
    // inside the loaded file (rel/outer.jsonic -> ./inner.jsonic) likewise
    // resolves against that file's own directory. The base is seeded via a real
    // anchor file so resolvefolder() yields the test directory.
    const anchor = Path.resolve(__dirname, '../test/t01.jsonic')
    assert.deepEqual(
      j1.parse('@"./rel/outer.jsonic"', { multisource: { path: anchor } }),
      { o: 1, inner: { v: 7 } }
    )
  })


  test('cycle detection', () => {
    // Without this a -> b -> a recursed until the stack overflowed: a
    // RangeError from deep inside the engine, with no source position and
    // no hint as to which files were at fault.
    const mk = (files: Record<string, string>) =>
      new Tabnas().use(jsonic).use(MultiSource, {
        resolver: makeMemResolver(files),
      })
    const codeOf = (fn: () => any) => {
      try { fn(); return undefined } catch (e: any) { return e.code }
    }

    // Direct, two-step and three-step loops are all caught.
    assert.equal(
      codeOf(() => mk({ 'a.jsonic': '@"a.jsonic"' }).parse('@"a.jsonic"')),
      'multisource_cycle')
    assert.equal(
      codeOf(() => mk({
        'a.jsonic': '@"b.jsonic"', 'b.jsonic': '@"a.jsonic"',
      }).parse('@"a.jsonic"')),
      'multisource_cycle')
    assert.equal(
      codeOf(() => mk({
        'a.jsonic': '@"b.jsonic"',
        'b.jsonic': '@"c.jsonic"',
        'c.jsonic': '@"a.jsonic"',
      }).parse('@"a.jsonic"')),
      'multisource_cycle')

    // The message names the loop, not just the file.
    try {
      mk({ 'a.jsonic': '@"b.jsonic"', 'b.jsonic': '@"a.jsonic"' })
        .parse('@"a.jsonic"')
      assert.fail('should throw')
    } catch (e: any) {
      assert.match(
        e.message.replace(/\x1b\[[0-9;]*m/g, ''),
        /a\.jsonic -> b\.jsonic -> a\.jsonic/)
    }

    // Reuse is not a cycle. A file included from two branches (a diamond),
    // or twice from the same one, is fine — the check is against the
    // ancestor chain, not against everything already visited.
    assert.deepEqual(
      mk({
        'base.jsonic': 'x:1',
        'l.jsonic': '@"base.jsonic"',
        'r.jsonic': '@"base.jsonic"',
      }).parse('l: @"l.jsonic", r: @"r.jsonic"'),
      { l: { x: 1 }, r: { x: 1 } })

    assert.deepEqual(
      mk({ 'base.jsonic': 'x:1' })
        .parse('a: @"base.jsonic", b: @"base.jsonic"'),
      { a: { x: 1 }, b: { x: 1 } })

    // A long acyclic chain still works.
    assert.deepEqual(
      mk({
        'a.jsonic': '@"b.jsonic"',
        'b.jsonic': '@"c.jsonic"',
        'c.jsonic': 'z:1',
      }).parse('@"a.jsonic"'),
      { z: 1 })
  })

})


// A disk keyed by win32 paths, shaped like the parts of node:fs the file
// resolver reads.
function win32Disk(files: Record<string, string>) {
  const W = NodePath.win32
  return {
    statSync: (p: string) => {
      const k = W.resolve(p)
      if (null != files[k]) return { isFile: () => true }
      if (Object.keys(files).some((f) => f.startsWith(k + '\\'))) {
        return { isFile: () => false }
      }
      throw Object.assign(new Error('ENOENT: ' + p), { code: 'ENOENT' })
    },
    readFileSync: (p: string) => {
      const k = W.resolve(p)
      if (null != files[k]) return files[k]
      throw Object.assign(new Error('ENOENT: ' + p), { code: 'ENOENT' })
    },
  }
}

// The file resolver as Windows loads it, with `disk` as its node:fs.
function win32FileResolver(disk: any): typeof makeFileResolver {
  const file = require.resolve('../dist/resolver/file')
  const M: any = NodeModule
  const load = M._load
  M._load = function (req: string, parent: any, ...rest: any[]) {
    if (file === parent?.filename) {
      if ('node:path' === req || 'path' === req) return NodePath.win32
      if ('node:fs' === req || 'fs' === req) return disk
    }
    return load.call(this, req, parent, ...rest)
  }
  const cached = require.cache[file]
  delete require.cache[file]
  try {
    return require(file).makeFileResolver
  }
  finally {
    M._load = load
    if (cached) require.cache[file] = cached
    else delete require.cache[file]
  }
}
