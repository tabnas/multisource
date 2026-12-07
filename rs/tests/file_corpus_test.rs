// The real-filesystem cases, over the same `ts/test/*` source files the
// canonical TypeScript suite loads. A shared fixture cannot carry a
// filesystem, so `ts/test/multisource.test.ts` and `go/resolver_test.go`
// cover this ground in their own languages and this file is the Rust
// half.
//
// The files are read, never executed: a `.js` source is text unless the
// application registers a processor that runs it, in every port, and only
// TypeScript ships one.

mod common;

use std::path::Path;

use tabnas_multisource::{FileResolver, MultiSourceOptions};

use common::{make_with, to_json, with_json};

fn ts_test_dir() -> String {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("rs/ has a parent")
        .join("ts")
        .join("test")
        .to_string_lossy()
        .into_owned()
}

fn file_parser() -> tabnas::Tabnas {
    make_with(MultiSourceOptions::new(FileResolver::new()).with_path(ts_test_dir()))
}

/// [`file_parser`] with a `json` processor registered, for the cases
/// whose files include `k03.json`. The plugin ships none, so without it
/// that file would be raw text.
fn file_parser_with_json() -> tabnas::Tabnas {
    make_with(with_json(
        MultiSourceOptions::new(FileResolver::new()).with_path(ts_test_dir()),
    ))
}

/// Ports the TypeScript `basic-file` test: a reference beside the base
/// path, at the top level, before a pair, after one, and twice over.
#[test]
fn a_file_reference_splices_wherever_it_stands() {
    let parser = file_parser();
    let cases: [(&str, serde_json::Value); 6] = [
        (
            r#"a:1,b:@"t01.jsonic""#,
            serde_json::json!({"a":1.0,"b":{"c":2.0}}),
        ),
        (r#"@"t01.jsonic""#, serde_json::json!({"c":2.0})),
        (r#"a:1,@"t01.jsonic""#, serde_json::json!({"a":1.0,"c":2.0})),
        (r#"@"t01.jsonic",a:1"#, serde_json::json!({"c":2.0,"a":1.0})),
        (
            r#"a:1,@"t01.jsonic",b:2"#,
            serde_json::json!({"a":1.0,"c":2.0,"b":2.0}),
        ),
        (
            r#"a:1,@"t01.jsonic",b:2,@"t01.jsonic","#,
            serde_json::json!({"a":1.0,"c":2.0,"b":2.0}),
        ),
    ];
    for (src, want) in cases {
        assert_eq!(
            to_json(
                &parser
                    .parse(src)
                    .unwrap_or_else(|error| panic!("{src}: {error}"))
            ),
            want,
            "{src}"
        );
    }
}

/// `t02.jsonic` pulls in a subfolder source and merges another file's
/// keys at its top level, all through paths relative to itself.
#[test]
fn a_loaded_file_resolves_its_own_relative_references() {
    let parser = file_parser();
    assert_eq!(
        to_json(
            &parser
                .parse(r#"a:1,b:@"t02.jsonic",c:3"#)
                .expect("the tree of files loads")
        ),
        serde_json::json!({"a":1.0,"b":{"d":2.0,"e":{"f":4.0},"g":9.0},"c":3.0})
    );
}

/// Ports the TypeScript `file-implicit` test: a reference with no
/// extension finds the `.jsonic` file.
#[test]
fn an_extensionless_file_reference_finds_the_jsonic_file() {
    let parser = file_parser();
    assert_eq!(
        to_json(&parser.parse(r#"a:1,b:@"t01""#).expect("the file loads")),
        serde_json::json!({"a":1.0,"b":{"c":2.0}})
    );
}

/// Ports the TypeScript `file-kind` test for the kinds Rust has: a
/// `.jsonic` source re-parses and a `.json` source reads as JSON through
/// the registered `json` processor.
#[test]
fn the_file_kinds_select_their_processors() {
    let parser = file_parser_with_json();
    assert_eq!(
        to_json(
            &parser
                .parse(r#"a:1,b:@"k01.jsonic",f:@"k03.json""#)
                .expect("both files load")
        ),
        serde_json::json!({"a":1.0,"b":{"c":2.0},"f":{"g":4.0}})
    );
}

/// The rest of the TypeScript `file-kind` test: `k04.jsc` is a `.jsc`
/// source that itself pulls a `.jsonic`, a `.js` and a `.json` file,
/// each by a path relative to itself, so one reference exercises the
/// kind table over real files.
///
/// The `d` slot holds the module as text, which is what every port
/// gives by default. The canonical test registers TypeScript's opt-in
/// JavaScript processor, and so reads `{"e":3}` there.
#[test]
fn a_jsc_source_loads_the_tree_of_kinds_beneath_it() {
    let parser = file_parser_with_json();
    let value = parser
        .parse(r#"@"k04.jsc""#)
        .expect("the chain of files loads");
    let json = to_json(&value);

    assert_eq!(json["a"], serde_json::json!(1.0));
    assert_eq!(json["b"], serde_json::json!({"c":2.0}));
    assert_eq!(json["f"], serde_json::json!({"g":4.0}));
    assert_eq!(
        json["d"],
        serde_json::json!(std::fs::read_to_string(
            std::path::Path::new(&ts_test_dir()).join("k02.js")
        )
        .expect("k02.js is on disk")),
        "a js source is text here, not the module's exports"
    );
}

/// A `.js` source is text: no port runs one unless the application
/// registers a processor that does. Ports the TypeScript
/// `js-is-text-by-default` test.
#[test]
fn a_js_source_is_text() {
    let value = file_parser()
        .parse(r#"d:@"k02.js""#)
        .expect("the file is read, just not executed");
    assert_eq!(
        to_json(&value)["d"],
        serde_json::json!(std::fs::read_to_string(
            std::path::Path::new(&ts_test_dir()).join("k02.js")
        )
        .expect("k02.js is on disk")),
        "the module text is the value, not the module's exports"
    );
}

/// `.js` is not an implicit extension, so an extensionless reference
/// does not find `k02.js`.
#[test]
fn a_js_file_is_not_found_by_an_extensionless_reference() {
    let error = file_parser()
        .parse(r#"d:@"k02""#)
        .expect_err("nothing but a .js file is there");
    assert_eq!(error.code, "multisource_not_found");
    assert!(
        !error.hint.lines().any(|line| line.ends_with(".js")),
        "the search does not consider .js: {}",
        error.hint
    );
}

/// Ports the TypeScript `file-pathfinder` test: the pathfinder rewrites
/// the reference before it is resolved.
#[test]
fn a_pathfinder_rewrites_a_file_reference() {
    let dir = ts_test_dir();
    let parser = make_with(
        MultiSourceOptions::new(
            FileResolver::new().with_pathfinder(move |reference| format!("f01/{reference}")),
        )
        .with_path(dir),
    );
    assert_eq!(
        to_json(
            &parser
                .parse(r#"b:@"f01t01.jsonic""#)
                .expect("the file loads")
        ),
        serde_json::json!({"b":{"f":4.0}})
    );
}

/// Ports the TypeScript `error-file` test: a syntax error inside a
/// loaded file fails the parse, and a syntax error inside a file loaded
/// BY a loaded file fails it too.
#[test]
fn a_syntax_error_inside_a_loaded_file_fails_the_parse() {
    let parser = file_parser();
    for src in [r#"@"e02.jsonic""#, r#"@"e01.jsonic""#] {
        let error = parser.parse(src).expect_err("the loaded file is malformed");
        assert!(!error.code.is_empty(), "{src}: {error}");
    }
}

/// Ports the TypeScript `pkg-relative-ref` test's shape without the
/// package part: a relative reference inside a loaded file resolves
/// against that file's own directory, here one folder down.
#[test]
fn a_relative_reference_inside_a_subfolder_file_resolves_there() {
    let parser = file_parser();
    assert_eq!(
        to_json(
            &parser
                .parse(r#"@"./rel/outer.jsonic""#)
                .expect("the pair of files loads")
        ),
        serde_json::json!({"o":1.0,"inner":{"v":7.0}})
    );
}

/// The preload scan reads the real `ts/test` folder: the extensions
/// asked for, recursively. Ports the TypeScript `preload-basic`,
/// `preload-extensions` and `preload-recursive` tests.
#[test]
fn a_preload_reads_the_real_folder() {
    use tabnas_multisource::{preload_files, PreloadOptions};

    let dir = ts_test_dir();
    let filemap = preload_files(
        &PreloadOptions::new([dir.clone()])
            .with_ext([".jsonic"])
            .with_recursive(true),
    );
    assert!(
        filemap.keys().any(|key| key.ends_with("t01.jsonic")),
        "the scan found the .jsonic files: {:?}",
        filemap.keys().collect::<Vec<_>>()
    );
    assert!(
        filemap.keys().any(|key| key.contains("f01")),
        "a recursive scan descends"
    );
    assert!(
        !filemap.keys().any(|key| key.ends_with(".js")),
        "and loads only the extensions asked for"
    );

    let flat = preload_files(&PreloadOptions::new([dir.clone()]).with_ext([".jsonic"]));
    assert!(
        !flat.keys().any(|key| key.contains("f01")),
        "a non-recursive scan stays at the root: {:?}",
        flat.keys().collect::<Vec<_>>()
    );

    let defaults = preload_files(&PreloadOptions::new([dir]));
    assert!(defaults.keys().any(|key| key.ends_with(".jsonic")));
    assert!(defaults.keys().any(|key| key.ends_with(".json")));
    assert!(!defaults.keys().any(|key| key.ends_with(".js")));
}

/// A preloaded map serves the parse with the files gone from the disk,
/// which is what proves the parse read no file. Ports the TypeScript
/// and Go `preload-file-resolver` tests.
#[test]
fn a_preload_serves_the_parse_after_the_files_are_gone() {
    use tabnas_multisource::{preload_files, PreloadOptions};

    let dir = std::env::temp_dir().join(format!(
        "tabnas-multisource-preload-{}-{:?}",
        std::process::id(),
        std::thread::current().id()
    ));
    std::fs::create_dir_all(dir.join("f01")).expect("a scratch folder");
    std::fs::write(dir.join("t01.jsonic"), "c:2").expect("a scratch file");
    std::fs::write(dir.join("f01").join("f01t01.jsonic"), "f:4").expect("a scratch file");

    let folder = dir.to_string_lossy().into_owned();
    let filemap = preload_files(
        &PreloadOptions::new([folder.clone()])
            .with_ext([".jsonic"])
            .with_recursive(true),
    );
    assert_eq!(filemap.len(), 2, "{filemap:?}");

    std::fs::remove_dir_all(&dir).expect("the scratch folder is removed");

    let parser = make_with(
        MultiSourceOptions::new(FileResolver::new().with_preload(filemap))
            .with_path(folder)
            .with_preload(
                PreloadOptions::new([dir.to_string_lossy().into_owned()])
                    .with_ext([".jsonic"])
                    .with_recursive(true),
            ),
    );
    assert_eq!(
        to_json(
            &parser
                .parse(r#"@"t01.jsonic""#)
                .expect("the preloaded file loads")
        ),
        serde_json::json!({"c":2.0})
    );
}

/// The package resolver over the real filesystem: a sub-path reference,
/// a folder index, and a package's `package.json` `main`, each found by
/// walking up from a nested directory. Ports `go/resolver_test.go`
/// `TestPkgResolver*`.
#[test]
fn the_package_resolver_reads_real_node_modules() {
    use tabnas_multisource::PkgResolver;

    let dir = std::env::temp_dir().join(format!(
        "tabnas-multisource-pkg-{}-{:?}",
        std::process::id(),
        std::thread::current().id()
    ));
    let modules = dir.join("node_modules");
    let write = |path: std::path::PathBuf, content: &str| {
        std::fs::create_dir_all(path.parent().expect("a parent")).expect("a scratch folder");
        std::fs::write(path, content).expect("a scratch file");
    };
    write(modules.join("mypkg").join("zed.jsonic"), "{zed:99}");
    write(modules.join("idxpkg").join("index.jsonic"), "{i:5}");
    write(
        modules.join("mainpkg").join("package.json"),
        r#"{"main":"main.jsonic"}"#,
    );
    write(modules.join("mainpkg").join("main.jsonic"), "{z:11}");
    let nested = dir.join("a").join("b").join("c");
    std::fs::create_dir_all(&nested).expect("a nested scratch folder");

    let parser = make_with(MultiSourceOptions::new(
        PkgResolver::new().with_paths([nested.to_string_lossy().into_owned()]),
    ));

    let cases: [(&str, serde_json::Value); 3] = [
        (
            r#"{c:@"mypkg/zed.jsonic"}"#,
            serde_json::json!({"zed":99.0}),
        ),
        (r#"{c:@"idxpkg"}"#, serde_json::json!({"i":5.0})),
        (r#"{c:@"mainpkg"}"#, serde_json::json!({"z":11.0})),
    ];
    for (src, want) in cases {
        assert_eq!(
            to_json(
                &parser
                    .parse(src)
                    .unwrap_or_else(|error| panic!("{src}: {error}"))
            )["c"],
            want,
            "{src}"
        );
    }

    assert_eq!(
        parser
            .parse(r#"{x:@"nopkg/zed.jsonic"}"#)
            .expect_err("nothing installs nopkg")
            .code,
        "multisource_not_found"
    );

    std::fs::remove_dir_all(&dir).expect("the scratch folder is removed");
}

/// The preload workflow exists so a parse can run with the files gone,
/// and a preloaded source may itself hold a relative reference. That
/// needs the membership test behind the base to consult the preload as
/// well as the filesystem: consulting only the filesystem made the
/// source look like a FOLDER, and `./child.jsonic` was then searched for
/// beneath `main.jsonic` rather than beside it.
#[test]
fn a_preloaded_source_resolves_its_relative_references_with_the_files_gone() {
    use tabnas_multisource::{preload_files, PreloadOptions};

    let dir = common::scratch_dir("preload-relative");
    let tree = dir.join("t");
    std::fs::create_dir_all(&tree).expect("a scratch folder");
    std::fs::write(tree.join("main.jsonic"), r#"{x:@"./child.jsonic"}"#).expect("a scratch file");
    std::fs::write(tree.join("child.jsonic"), "{c:1}").expect("a scratch file");

    let filemap = preload_files(
        &PreloadOptions::new([dir.to_string_lossy().into_owned()])
            .with_ext([".jsonic"])
            .with_recursive(true),
    );
    assert_eq!(filemap.len(), 2, "{filemap:?}");

    std::fs::remove_dir_all(&dir).expect("the scratch folder is removed");

    let parser = make_with(
        MultiSourceOptions::new(FileResolver::new().with_preload(filemap))
            .with_path(tree.to_string_lossy().into_owned()),
    );
    assert_eq!(
        to_json(
            &parser
                .parse(r#"@"main.jsonic""#)
                .expect("the preloaded source and its relative reference both load")
        ),
        serde_json::json!({"x":{"c":1.0}})
    );
}

/// A package that declares a `main` AND ships an `index.jsonic` is a
/// normal layout, and Node's `require.resolve` -- the resolver the
/// canonical TypeScript delegates to -- reads the manifest before it
/// looks for an index. Measured against Node 24:
/// `require.resolve('bothpkg')` returns `bothpkg/main.jsonic`.
#[test]
fn a_package_prefers_its_declared_main_over_its_index() {
    use tabnas_multisource::PkgResolver;

    let dir = common::scratch_dir("pkg-main");
    let pkg = dir.join("node_modules").join("bothpkg");
    std::fs::create_dir_all(&pkg).expect("a scratch package");
    std::fs::write(pkg.join("package.json"), r#"{"main":"main.jsonic"}"#).expect("a manifest");
    std::fs::write(pkg.join("main.jsonic"), "{z:11}").expect("the declared main");
    std::fs::write(pkg.join("index.jsonic"), "{i:5}").expect("an index beside it");

    let parser = make_with(MultiSourceOptions::new(
        PkgResolver::new().with_paths([dir.to_string_lossy().into_owned()]),
    ));
    assert_eq!(
        to_json(
            &parser
                .parse(r#"{c:@"bothpkg"}"#)
                .expect("the package resolves")
        )["c"],
        serde_json::json!({"z":11.0}),
        "the declared main wins, as require.resolve chooses it"
    );

    std::fs::remove_dir_all(&dir).expect("the scratch folder is removed");
}

/// The directory of a bare relative filename is EMPTY, which is what the
/// canonical resolver's `Path.parse(path).dir` returns for it (measured
/// against Node 24: `''`) and what `source_dir` returns. Falling back to
/// the filename made a source its own folder, so a reference beside it
/// was resolved beneath it.
#[test]
fn the_directory_of_a_bare_filename_is_empty_as_in_the_canonical_resolver() {
    use tabnas_multisource::{source_dir, OsFs, SourceFs};

    assert_eq!(OsFs.dir("main.jsonic"), "");
    assert_eq!(OsFs.dir("main.jsonic"), source_dir("main.jsonic"));
    assert_eq!(OsFs.dir("a/main.jsonic"), "a");
    assert_eq!(OsFs.dir("/a/main.jsonic"), "/a");
    // A root is its own parent, which is what stops an ancestor walk.
    assert_eq!(OsFs.dir("/"), "/");
}

/// And the consequence, through the resolver itself on the real
/// filesystem: a source named by a bare filename resolves a reference
/// beside it from the working directory, not from under itself.
#[test]
fn a_bare_filename_source_resolves_its_neighbour_from_the_working_directory() {
    use std::collections::BTreeMap;
    use tabnas::Value;
    use tabnas_multisource::{MultiSourceOptions, ResolverInput};

    let mut preload = BTreeMap::new();
    preload.insert("main.jsonic".to_string(), "{}".to_string());
    let resolver = FileResolver::new().with_preload(preload);

    let mut entry = indexmap::IndexMap::new();
    entry.insert("path".to_string(), Value::String("main.jsonic".to_string()));
    let mut meta = indexmap::IndexMap::new();
    meta.insert("multisource".to_string(), Value::object(entry));
    let meta = Value::object(meta);

    let options = MultiSourceOptions::default();
    let input = ResolverInput {
        options: &options,
        meta: &meta,
    };

    let resolution = tabnas_multisource::Resolver::resolve(&resolver, Some("child.jsonic"), &input);
    let cwd = std::env::current_dir().expect("a working directory");
    assert_eq!(
        resolution.spec.full.as_deref(),
        Some(
            cwd.join("child.jsonic")
                .to_string_lossy()
                .into_owned()
                .as_str()
        ),
        "a neighbour of a bare-named source is not beneath it"
    );
}
