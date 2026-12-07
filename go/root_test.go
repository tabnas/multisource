/* Copyright (c) 2026 Richard Rodger, MIT License */

package tabnasmultisource

import (
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"testing"
)

// Mirrors the TypeScript file-root test.
func TestFileResolverRoot(t *testing.T) {
	tmp, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	root := filepath.Join(tmp, "root")
	outside := filepath.Join(tmp, "outside.jsonic")
	writeTestFile(t, filepath.Join(root, "inside.jsonic"), "a:1")
	writeTestFile(t, filepath.Join(root, "sub", "ref.jsonic"), `b:@"../inside.jsonic"`)
	writeTestFile(t, outside, "secret:1")
	writeTestFile(t, filepath.Join(tmp, "rootx", "x.jsonic"), "x:1")

	confined := makeJsonic(MultiSourceOptions{
		Resolver: MakeFileResolver(FileResolverOptions{Root: root}),
		Path:     root,
	})
	open := makeJsonic(MultiSourceOptions{Resolver: MakeFileResolver(), Path: root})

	refused := func(src string) {
		t.Helper()
		_, err := confined.Parse(src)
		if code, _ := parseErr(t, err); code != "multisource_not_found" {
			t.Errorf("%s: %s", src, code)
		}
	}
	parses := func(src string, want any) {
		t.Helper()
		r, err := confined.Parse(src)
		if err != nil {
			t.Fatalf("%s: %v", src, err)
		}
		assert(t, src, r, want)
	}

	parses(`@"inside.jsonic"`, map[string]any{"a": float64(1)})
	parses(`@"sub/ref.jsonic"`, map[string]any{"b": map[string]any{"a": float64(1)}})
	r, err := open.Parse(`@"../outside.jsonic"`)
	if err != nil {
		t.Fatal(err)
	}
	assert(t, "open", r, map[string]any{"secret": float64(1)})

	refused(`@"../outside.jsonic"`)
	refused(`@"../missing.jsonic"`)
	refused(`@"../outside"`)
	refused(`@` + strconv.Quote(filepath.ToSlash(outside)))
	refused(`@"../rootx/x.jsonic"`)

	// A relative root names the directory a relative reference would.
	t.Run("relative", func(t *testing.T) {
		t.Chdir(tmp)
		relative := makeJsonic(MultiSourceOptions{
			Resolver: MakeFileResolver(FileResolverOptions{Root: "root"}),
			Path:     root,
		})
		if _, err := relative.Parse(`@"inside.jsonic"`); err != nil {
			t.Fatal(err)
		}
		_, err := relative.Parse(`@"../outside.jsonic"`)
		if code, _ := parseErr(t, err); code != "multisource_not_found" {
			t.Fatalf("relative: %s", code)
		}
	})

	// A preloaded path outside the root is refused like any other.
	preloaded := makeJsonic(MultiSourceOptions{
		Resolver: MakeFileResolver(FileResolverOptions{
			Root: root, Preload: map[string]string{outside: "p:1"},
		}),
		Path: root,
	})
	_, err = preloaded.Parse(`@"../outside.jsonic"`)
	if code, _ := parseErr(t, err); code != "multisource_not_found" {
		t.Fatalf("preload: %s", code)
	}

	// Links are judged by where they point. Skipped where the platform
	// refuses to create them.
	links := [][2]string{
		{outside, filepath.Join(root, "link.jsonic")},
		{filepath.Join(tmp, "nothere.jsonic"), filepath.Join(root, "dangle.jsonic")},
		{tmp, filepath.Join(root, "up")},
		{filepath.Join(root, "inside.jsonic"), filepath.Join(root, "alias.jsonic")},
	}
	for _, l := range links {
		if err := os.Symlink(l[0], l[1]); err != nil {
			if errors.Is(err, os.ErrPermission) || os.IsPermission(err) {
				t.Skipf("symlinks unavailable: %v", err)
			}
			t.Fatal(err)
		}
	}
	refused(`@"link.jsonic"`)
	refused(`@"dangle.jsonic"`)
	refused(`@"up/outside.jsonic"`)
	parses(`@"alias.jsonic"`, map[string]any{"a": float64(1)})
}

// An injected filesystem has no links, so the root is compared lexically.
func TestFileResolverRootFS(t *testing.T) {
	fsys := mapFS(map[string]string{
		"r/a.jsonic":  "a:1",
		"r/b.jsonic":  `@"../o/c.jsonic"`,
		"o/c.jsonic":  "c:1",
		"rx/d.jsonic": "d:1",
	})
	j := makeJsonic(MultiSourceOptions{
		Resolver: MakeFileResolver(FileResolverOptions{Root: "r"}),
		FS:       fsys,
		Path:     "r",
	})

	r, err := j.Parse(`@"a.jsonic"`)
	if err != nil {
		t.Fatal(err)
	}
	assert(t, "inside", r, map[string]any{"a": float64(1)})

	for _, src := range []string{`@"/o/c.jsonic"`, `@"b.jsonic"`, `@"../rx/d.jsonic"`} {
		_, err := j.Parse(src)
		if code, _ := parseErr(t, err); code != "multisource_not_found" {
			t.Errorf("%s: %s", src, code)
		}
	}
}

// Mirrors the TypeScript pkg-root test.
func TestPkgResolverRoot(t *testing.T) {
	tmp, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	writeTestFile(t, filepath.Join(tmp, "node_modules", "confined-pkg", "conf.jsonic"), "k:1")
	app := filepath.Join(tmp, "app")
	if err := os.MkdirAll(app, 0o755); err != nil {
		t.Fatal(err)
	}

	parse := func(root string) (any, error) {
		return makeJsonic(MultiSourceOptions{
			Resolver: MakePkgResolver(PkgResolverOptions{Paths: []string{app}, Root: root}),
		}).Parse(`@"confined-pkg/conf.jsonic"`)
	}

	r, err := parse(tmp)
	if err != nil {
		t.Fatal(err)
	}
	assert(t, "pkg-inside", r, map[string]any{"k": float64(1)})

	_, err = parse(app)
	if code, _ := parseErr(t, err); code != "multisource_not_found" {
		t.Fatalf("pkg-outside: %s", code)
	}
}

func TestPkgResolverRootFS(t *testing.T) {
	fsys := mapFS(map[string]string{
		"node_modules/p/conf.jsonic": "k:1",
		"app/.keep":                  "",
	})
	parse := func(root string) (any, error) {
		return makeJsonic(MultiSourceOptions{
			Resolver: MakePkgResolver(PkgResolverOptions{Paths: []string{"app"}, Root: root}),
			FS:       fsys,
		}).Parse(`@"p/conf.jsonic"`)
	}

	r, err := parse(".")
	if err != nil {
		t.Fatal(err)
	}
	assert(t, "pkg-fs-inside", r, map[string]any{"k": float64(1)})

	_, err = parse("app")
	if code, _ := parseErr(t, err); code != "multisource_not_found" {
		t.Fatalf("pkg-fs-outside: %s", code)
	}
}
