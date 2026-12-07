// The Rust side of every row in ../DIVERGENCE.md, pinned so a change
// fails here and names the row to revisit.
//
// No divergence is recorded. What remains is where Rust matches
// TypeScript and Go cannot, pinned so it is not "aligned" to Go by
// mistake.

mod common;

use std::path::Path;

use tabnas_multisource::{FileResolver, MultiSourceOptions};

use common::{make_with, to_json};

fn ts_test_dir() -> String {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("rs/ has a parent")
        .join("ts")
        .join("test")
        .to_string_lossy()
        .into_owned()
}

/// A processor entry may name another kind. TypeScript allows one level
/// of that aliasing and Go cannot express it, so Go reads
/// `ts/test/t04.foo` as raw text where TypeScript reads it as `{a: 1}`.
/// Rust matches TypeScript.
#[test]
fn a_processor_alias_matches_typescript_where_go_cannot() {
    let parser = make_with(
        MultiSourceOptions::new(FileResolver::new())
            .with_path(ts_test_dir())
            .with_processor_alias("foo", "jsonic"),
    );
    let value = parser.parse(r#"@"t04.foo""#).expect("the alias resolves");
    assert_eq!(to_json(&value), serde_json::json!({ "a": 1.0 }));
}
