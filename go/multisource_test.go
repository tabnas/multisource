/* Copyright (c) 2025 Richard Rodger, MIT License */

package tabnasmultisource

import (
	"reflect"
	"strings"
	"testing"

	jsonic "github.com/tabnas/jsonic/go"
	tabnas "github.com/tabnas/parser/go"
	path "github.com/tabnas/path/go"
)

// plainify recursively rewrites the parser's insertion-ordered *OrderedMap
// object node into a plain map[string]any (and walks lists), so a parse result
// can be compared value-for-value against a plain map[string]any expectation
// with reflect.DeepEqual. The alphabetical->source key-order change is a
// representation detail these value/structure assertions do not care about.
func plainify(v any) any {
	switch m := v.(type) {
	case *tabnas.OrderedMap:
		out := make(map[string]any, len(m.Vals))
		for _, k := range m.Keys {
			out[k] = plainify(m.Vals[k])
		}
		return out
	case map[string]any:
		out := make(map[string]any, len(m))
		for k, val := range m {
			out[k] = plainify(val)
		}
		return out
	case []any:
		out := make([]any, len(m))
		for i, val := range m {
			out[i] = plainify(val)
		}
		return out
	}
	return v
}

// asMap unwraps a parse result into its underlying key->value map, accepting
// either the parser's *OrderedMap object node or a plain map[string]any. Tests
// that index a single key off the result (m["x"]) do not need key order.
func asMap(v any) map[string]any {
	m, _ := tabnas.AsStringMap(v)
	return m
}

// assert is a test helper that checks deep equality, treating the parser's
// ordered *OrderedMap object node and a plain map[string]any as equal when
// their keys/values match (order-agnostic).
func assert(t *testing.T, name string, got, want any) {
	t.Helper()
	if !reflect.DeepEqual(plainify(got), plainify(want)) {
		t.Errorf("%s:\n  got:  %#v\n  want: %#v", name, got, want)
	}
}

func TestHappy(t *testing.T) {
	files := map[string]string{
		"a.jsonic": `{a:1}`,
		"b.jsc":    `{b:2}`,
		"c.txt":    `CCC`,
		"d.json":   `{"d":3}`,
	}

	j := makeJsonic(MultiSourceOptions{
		Resolver:  MakeMemResolver(files),
		Processor: jsonProcessors(),
	})

	r, err := j.Parse(`{a: @a.jsonic}`)
	if err != nil {
		t.Fatal(err)
	}
	m := asMap(r)
	assert(t, "jsonic-ref", m["a"], map[string]any{"a": float64(1)})

	r, err = j.Parse(`{c: @c.txt}`)
	if err != nil {
		t.Fatal(err)
	}
	m = asMap(r)
	assert(t, "txt-ref", m["c"], "CCC")

	r, err = j.Parse(`{d: @d.json}`)
	if err != nil {
		t.Fatal(err)
	}
	m = asMap(r)
	assert(t, "json-ref", m["d"], map[string]any{"d": float64(3)})
}

func TestImplicitExt(t *testing.T) {
	files := map[string]string{
		"a.jsonic": `{a:1}`,
		"b.jsc":    `{b:2}`,
		"c.json":   `{"c":3}`,
	}

	j := makeJsonic(MultiSourceOptions{
		Resolver:  MakeMemResolver(files),
		Processor: jsonProcessors(),
	})

	r, err := j.Parse(`{x: @a}`)
	if err != nil {
		t.Fatal(err)
	}
	m := asMap(r)
	assert(t, "implicit-jsonic", m["x"], map[string]any{"a": float64(1)})

	r, err = j.Parse(`{x: @b}`)
	if err != nil {
		t.Fatal(err)
	}
	m = asMap(r)
	assert(t, "implicit-jsc", m["x"], map[string]any{"b": float64(2)})

	r, err = j.Parse(`{x: @c}`)
	if err != nil {
		t.Fatal(err)
	}
	m = asMap(r)
	assert(t, "implicit-json", m["x"], map[string]any{"c": float64(3)})
}

func TestMultipleSources(t *testing.T) {
	files := map[string]string{
		"a.jsonic": `{a:1}`,
		"b.jsonic": `{b:2}`,
	}

	j := makeJsonic(MultiSourceOptions{
		Resolver: MakeMemResolver(files),
	})

	r, err := j.Parse(`{x: @a.jsonic, y: @b.jsonic}`)
	if err != nil {
		t.Fatal(err)
	}
	m := asMap(r)
	assert(t, "multi-a", m["x"], map[string]any{"a": float64(1)})
	assert(t, "multi-b", m["y"], map[string]any{"b": float64(2)})
}

func TestNotFound(t *testing.T) {
	files := map[string]string{}

	j := makeJsonic(MultiSourceOptions{
		Resolver: MakeMemResolver(files),
	})

	// An unresolvable reference is an error, not a silent nil — the same
	// contract as the TypeScript plugin (multisource_not_found).
	r, err := j.Parse(`{x: @missing}`)
	if err == nil {
		t.Fatalf("expected multisource_not_found, got %#v", r)
	}
	if !strings.Contains(err.Error(), "multisource_not_found") {
		t.Errorf("error = %q, want multisource_not_found", err.Error())
	}
}

func TestBasePath(t *testing.T) {
	files := map[string]string{
		"data/a.jsonic": `{a:1}`,
	}

	j := makeJsonic(MultiSourceOptions{
		Resolver: MakeMemResolver(files),
		Path:     "data",
	})

	r, err := j.Parse(`{x: @a.jsonic}`)
	if err != nil {
		t.Fatal(err)
	}
	m := asMap(r)
	assert(t, "base-path", m["x"], map[string]any{"a": float64(1)})
}

func TestJSONSource(t *testing.T) {
	files := map[string]string{
		"config.json": `{"host":"localhost","port":8080}`,
	}

	j := makeJsonic(MultiSourceOptions{
		Resolver:  MakeMemResolver(files),
		Processor: jsonProcessors(),
	})

	r, err := j.Parse(`{config: @config.json}`)
	if err != nil {
		t.Fatal(err)
	}
	m := asMap(r)
	cfg := asMap(m["config"])
	assert(t, "json-host", cfg["host"], "localhost")
	assert(t, "json-port", cfg["port"], float64(8080))
}

// TestJSONDefaultIsRawText checks that there is no built-in json processor.
// With the default options a .json source falls through to the raw-text
// processor like any other unregistered kind, whether named in full or found
// through the implicit extensions. Registering a json processor through the
// processor option parses it.
func TestJSONDefaultIsRawText(t *testing.T) {
	files := map[string]string{
		"d.json": `{"d":3}`,
	}

	// Default options, typed form.
	j := makeJsonic(MultiSourceOptions{
		Resolver: MakeMemResolver(files),
	})
	for _, src := range []string{`x:@d.json`, `x:@d`} {
		r, err := j.Parse(src)
		if err != nil {
			t.Fatalf("%s: %v", src, err)
		}
		assert(t, "default-raw "+src, asMap(r)["x"], `{"d":3}`)
	}

	// Default options, plain option keys.
	jp := jsonic.Make()
	if err := jp.Use(MultiSource, map[string]any{
		"resolver": MakeMemResolver(files),
	}); err != nil {
		t.Fatal(err)
	}
	r, err := jp.Parse(`x:@d.json`)
	if err != nil {
		t.Fatal(err)
	}
	assert(t, "default-raw-keys", asMap(r)["x"], `{"d":3}`)

	// A registered json processor parses it.
	jj := jsonic.Make()
	if err := jj.Use(MultiSource, map[string]any{
		"resolver":  MakeMemResolver(files),
		"processor": map[string]Processor{"json": jsonProcessor},
	}); err != nil {
		t.Fatal(err)
	}
	r, err = jj.Parse(`x:@d.json`)
	if err != nil {
		t.Fatal(err)
	}
	assert(t, "registered-json", asMap(r)["x"], map[string]any{"d": float64(3)})
}

func TestIndexFile(t *testing.T) {
	files := map[string]string{
		"mymod/index.jsonic": `{x:1}`,
	}

	j := makeJsonic(MultiSourceOptions{
		Resolver: MakeMemResolver(files),
	})

	r, err := j.Parse(`{mod: @mymod}`)
	if err != nil {
		t.Fatal(err)
	}
	m := asMap(r)
	assert(t, "index-file", m["mod"], map[string]any{"x": float64(1)})
}

func TestMixedValues(t *testing.T) {
	files := map[string]string{
		"a.jsonic": `{a:1}`,
	}

	j := makeJsonic(MultiSourceOptions{
		Resolver: MakeMemResolver(files),
	})

	r, err := j.Parse(`{x: @a.jsonic, y: 2, z: "hello"}`)
	if err != nil {
		t.Fatal(err)
	}
	m := asMap(r)
	assert(t, "ref-val", m["x"], map[string]any{"a": float64(1)})
	assert(t, "num-val", m["y"], float64(2))
	assert(t, "str-val", m["z"], "hello")
}

func TestEmptyInput(t *testing.T) {
	j := makeJsonic(MultiSourceOptions{
		Resolver: MakeMemResolver(map[string]string{}),
	})

	r, err := j.Parse(`{}`)
	if err != nil {
		t.Fatal(err)
	}
	assert(t, "empty", r, map[string]any{})
}

func TestResolvePathSpec(t *testing.T) {
	ps := ResolvePathSpec("a.jsonic", "base")
	assert(t, "full", ps.Full, "base/a.jsonic")
	assert(t, "kind", ps.Kind, "jsonic")
	assert(t, "abs", ps.Abs, false)

	ps = ResolvePathSpec("/abs/a.json", "base")
	assert(t, "abs-full", ps.Full, "/abs/a.json")
	assert(t, "abs-kind", ps.Kind, "json")
	assert(t, "abs-abs", ps.Abs, true)

	ps = ResolvePathSpec("noext", "")
	assert(t, "noext-full", ps.Full, "noext")
	assert(t, "noext-kind", ps.Kind, "")

	// A drive root is absolute on any platform; a drive letter alone is not.
	ps = ResolvePathSpec(`C:\m\a.jsonic`, "base")
	assert(t, "drive-full", ps.Full, `C:\m\a.jsonic`)
	assert(t, "drive-kind", ps.Kind, "jsonic")
	assert(t, "drive-abs", ps.Abs, true)

	ps = ResolvePathSpec("d:/m/a.jsonic", "base")
	assert(t, "drive-slash-full", ps.Full, "d:/m/a.jsonic")
	assert(t, "drive-slash-abs", ps.Abs, true)

	ps = ResolvePathSpec("C:m/a.jsonic", "base")
	assert(t, "drive-relative-full", ps.Full, "base/C:m/a.jsonic")
	assert(t, "drive-relative-abs", ps.Abs, false)
}

func TestBuildPotentials(t *testing.T) {
	exts := []string{".jsonic", ".jsc", ".json"}

	p := buildPotentials("foo", exts)
	assert(t, "pot-0", p[0], "foo")
	assert(t, "pot-1", p[1], "foo.jsonic")
	assert(t, "pot-2", p[2], "foo.jsc")
	assert(t, "pot-3", p[3], "foo.json")
	assert(t, "pot-idx-1", p[4], "foo/index.jsonic")

	p = buildPotentials("bar.json", exts)
	assert(t, "has-ext", len(p), 1)
	assert(t, "has-ext-0", p[0], "bar.json")
}

func TestCustomProcessor(t *testing.T) {
	files := map[string]string{
		"data.csv": "a,b,c",
	}

	csvProc := func(res *Resolution, opts *MultiSourceOptions, ctx *jsonic.Context, j *jsonic.Jsonic) {
		parts := make([]any, 0)
		for _, s := range splitCSV(res.Src) {
			parts = append(parts, s)
		}
		res.Val = parts
	}

	procs := map[string]Processor{
		NONE:  DefaultProcessor,
		"csv": csvProc,
	}

	j := makeJsonic(MultiSourceOptions{
		Resolver:  MakeMemResolver(files),
		Processor: procs,
	})

	r, err := j.Parse(`{data: @data.csv}`)
	if err != nil {
		t.Fatal(err)
	}
	m := asMap(r)
	assert(t, "csv", m["data"], []any{"a", "b", "c"})
}

// splitCSV is a simple CSV field splitter for testing.
func splitCSV(s string) []string {
	var result []string
	for _, field := range strings.Split(s, ",") {
		result = append(result, strings.TrimSpace(field))
	}
	return result
}

func TestAbsolutePath(t *testing.T) {
	files := map[string]string{
		"/etc/config.jsonic": `{env:"prod"}`,
	}

	j := makeJsonic(MultiSourceOptions{
		Resolver: MakeMemResolver(files),
		Path:     "ignored",
	})

	r, err := j.Parse(`{cfg: @/etc/config.jsonic}`)
	if err != nil {
		t.Fatal(err)
	}
	m := asMap(r)
	assert(t, "abs-path", m["cfg"], map[string]any{"env": "prod"})
}

func TestPathPlugin(t *testing.T) {
	files := map[string]string{
		"a.jsonic": `{a:1}`,
		"b.jsonic": `{b:2}`,
	}

	j := makeJsonic(MultiSourceOptions{
		Resolver: MakeMemResolver(files),
	})
	j.Use(path.Path, nil)

	r, err := j.Parse(`{x: @a.jsonic, y: @b.jsonic}`)
	if err != nil {
		t.Fatal(err)
	}
	m := asMap(r)
	assert(t, "path-a", m["x"], map[string]any{"a": float64(1)})
	assert(t, "path-b", m["y"], map[string]any{"b": float64(2)})
}

func TestMergeIntoMap(t *testing.T) {
	files := map[string]string{
		"a.jsonic": `{a:1}`,
	}

	j := makeJsonic(MultiSourceOptions{
		Resolver: MakeMemResolver(files),
	})

	r, err := j.Parse(`{x:2, @a.jsonic}`)
	if err != nil {
		t.Fatal(err)
	}
	m := asMap(r)
	assert(t, "merge-x", m["x"], float64(2))
	assert(t, "merge-a", m["a"], float64(1))
}

func TestTopLevelRef(t *testing.T) {
	files := map[string]string{
		"a.jsonic": `{a:1}`,
	}

	j := makeJsonic(MultiSourceOptions{
		Resolver: MakeMemResolver(files),
	})

	r, err := j.Parse(`@a.jsonic`)
	if err != nil {
		t.Fatal(err)
	}
	assert(t, "top-level", r, map[string]any{"a": float64(1)})
}

// TestDirectiveThenPair covers the README headline form `@"foo.jsonic" b:2`
// and the surrounding implicit-container cases — a top-level `@` directive
// followed by, preceded by, or interleaved with bare pairs. This is the case
// the new builtin pair-close (pairval, which reads r.Node[key] directly) made
// fragile: the implicit top-level map must be allocated so a following pair has
// a seeded node, and the {@foo} merge must deep-merge into the grandparent map
// in place so existing nested values survive and following pairs share the
// node. (Previously latently uncovered by the Go suite.)
func TestDirectiveThenPair(t *testing.T) {
	files := map[string]string{
		"a.jsonic": `a:1`,
		"b.jsonic": `a:{b:1,c:2}`,
		"d.jsonic": `d:3`,
	}
	j := makeJsonic(MultiSourceOptions{
		Resolver: MakeMemResolver(files),
	})

	cases := []struct {
		name string
		src  string
		want map[string]any
	}{
		// README headline: directive first, then a pair.
		{"directive-then-pair", `@a.jsonic b:2`,
			map[string]any{"a": float64(1), "b": float64(2)}},
		{"pair-then-directive", `b:2 @a.jsonic`,
			map[string]any{"a": float64(1), "b": float64(2)}},
		{"pair-directive-pair", `b:2 @a.jsonic c:3`,
			map[string]any{"a": float64(1), "b": float64(2), "c": float64(3)}},
		{"directive-only", `@a.jsonic`,
			map[string]any{"a": float64(1)}},

		// Two directives, bare and interleaved with pairs.
		{"two-directives", `@a.jsonic @d.jsonic`,
			map[string]any{"a": float64(1), "d": float64(3)}},
		{"directive-pair-directive", `@a.jsonic x:11 @d.jsonic`,
			map[string]any{"a": float64(1), "x": float64(11), "d": float64(3)}},

		// Deep-merge into the grandparent map: the existing `d:3` must
		// survive (in-place deep merge), not be overwritten.
		{"merge-keep-existing", `a:{d:3} @b.jsonic`,
			map[string]any{"a": map[string]any{"b": float64(1), "c": float64(2), "d": float64(3)}}},
		{"merge-then-override", `a:{d:3} @b.jsonic a:{d:4,f:5}`,
			map[string]any{"a": map[string]any{"b": float64(1), "c": float64(2), "d": float64(4), "f": float64(5)}}},
		{"directive-then-override", `@b.jsonic a:{d:4,f:5}`,
			map[string]any{"a": map[string]any{"b": float64(1), "c": float64(2), "d": float64(4), "f": float64(5)}}},
		{"merge-then-pair", `@b.jsonic y:2`,
			map[string]any{"a": map[string]any{"b": float64(1), "c": float64(2)}, "y": float64(2)}},
	}

	for _, tc := range cases {
		r, err := j.Parse(tc.src)
		if err != nil {
			t.Fatalf("%s (%q): %v", tc.name, tc.src, err)
		}
		assert(t, tc.name, r, tc.want)
	}
}
