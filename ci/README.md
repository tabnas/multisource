# ci/

The scripts the CI workflows run, kept here so that you can run the same
gate locally: `rust/run.sh` is the Rust gate, and
`.github/workflows/rust.yml` runs it (see "What still lives here").

To change CI, edit `.github/workflows/` in a reviewed pull request.
Session credentials push workflow files (admin `DECISIONS.md` ADR-8, as
amended 2026-09-24), so staging a workflow here first for a maintainer
to promote is optional. Two cases also involve admin:

- A workflow admin keeps a template for
  (`rollout/workflows/multisource__<file>`) is mirrored in that
  template at the same time, or admin `scripts/verify.sh` reports the
  drift and a maintainer's next `rollout/apply-workflows.sh --apply`
  would push the old text back.
- The stamped `clib.yml` and `clib-release.yml` (each carries a
  `tabnas-clib-template` marker) are never edited by hand. Change admin
  `tasks/clib-template/` and re-stamp with `tasks/adopt-clib.sh`, which
  writes both workflows straight into `.github/workflows/`. The new
  stamp lands in this repository's own reviewed pull request.

Sessions still cannot push tags, so a maintainer pushes any tag that a
tag-triggered workflow needs.

## Promoted, 2026-09-22

Both files that were staged here are now live, moved by the rollout
script rather than edited: `workflows/docs.yml` is
`.github/workflows/docs.yml` and `workflows/rust.yml` is
`.github/workflows/rust.yml`. Nothing is pending. Read the workflows
themselves rather than a description of them here.

## What still lives here

- **`rust/run.sh`** is the Rust gate itself: formatting, build, the
  shared fixtures, the in-language suites, doctests and clippy, each
  `--locked`, on the MSRV pinned in `rs/Cargo.toml`. Every crate comes
  from crates.io at the version `rs/Cargo.lock` records.
  `.github/workflows/rust.yml` clones no other repository and calls it;
  you can run it too. Until 10 December 2026 the workflow cloned
  `tabnas/parser`, `tabnas/json`, `tabnas/jsonic`, `tabnas/directive`,
  `tabnas/support`, `tabnas/path` and `tabnas/debug` beside the checkout,
  for a manifest that took them by path. `make test-rs` is the fast local
  loop.
