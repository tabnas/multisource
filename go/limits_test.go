/* Copyright (c) 2026 Richard Rodger, MIT License */

package tabnasmultisource

import (
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	jsonic "github.com/tabnas/jsonic/go"
	tabnas "github.com/tabnas/parser/go"
)

// parseErr returns the code and detail of a parse error, failing the test
// when there is none.
func parseErr(t *testing.T, err error) (string, string) {
	t.Helper()
	if err == nil {
		t.Fatal("expected an error, got none")
	}
	var te *tabnas.TabnasError
	if !errors.As(err, &te) {
		t.Fatalf("not a parse error: %v", err)
	}
	return te.Code, te.Detail
}

func limitParser(t *testing.T, files map[string]string, opts map[string]any) *jsonic.Jsonic {
	t.Helper()
	all := map[string]any{"resolver": MakeMemResolver(files)}
	for k, v := range opts {
		all[k] = v
	}
	j := jsonic.Make()
	if err := j.Use(MultiSource, all); err != nil {
		t.Fatalf("Use: %v", err)
	}
	return j
}

// chain is c0 -> c1 -> ... -> cn, with cn holding end:1.
func chain(n int) map[string]string {
	files := map[string]string{}
	for i := 0; i < n; i++ {
		files[fmt.Sprintf("c%d.jsonic", i)] = fmt.Sprintf(`@"c%d.jsonic"`, i+1)
	}
	files[fmt.Sprintf("c%d.jsonic", n)] = "end:1"
	return files
}

// Mirrors the TypeScript depth-limit test.
func TestDepthLimit(t *testing.T) {
	if DefaultMaxDepth != 64 {
		t.Fatalf("DefaultMaxDepth = %d", DefaultMaxDepth)
	}
	end := map[string]any{"end": float64(1)}

	r, err := limitParser(t, chain(63), nil).Parse(`@"c0.jsonic"`)
	if err != nil {
		t.Fatal(err)
	}
	assert(t, "chain-63", r, end)

	_, err = limitParser(t, chain(64), nil).Parse(`@"c0.jsonic"`)
	code, detail := parseErr(t, err)
	if code != "multisource_depth" || !strings.Contains(detail, "c64.jsonic") {
		t.Fatalf("chain-64: %s %q", code, detail)
	}

	r, err = limitParser(t, chain(70), map[string]any{"maxDepth": 100}).Parse(`@"c0.jsonic"`)
	if err != nil {
		t.Fatal(err)
	}
	assert(t, "max-100", r, end)

	_, err = limitParser(t, chain(3), map[string]any{"maxDepth": 3}).Parse(`@"c0.jsonic"`)
	if code, _ := parseErr(t, err); code != "multisource_depth" {
		t.Fatalf("max-3: %s", code)
	}

	// Zero, a negative or a non-number is the default.
	for _, max := range []any{0, -1, "x"} {
		_, err = limitParser(t, chain(64), map[string]any{"maxDepth": max}).Parse(`@"c0.jsonic"`)
		if code, _ := parseErr(t, err); code != "multisource_depth" {
			t.Fatalf("max %v: %s", max, code)
		}
	}

	// The typed options take the same limit.
	j := makeJsonic(MultiSourceOptions{Resolver: MakeMemResolver(chain(5)), MaxDepth: 5})
	if _, err := j.Parse(`@"c0.jsonic"`); err == nil {
		t.Fatal("typed MaxDepth: expected an error")
	}
}

// Each level references the next twice: 2^22 loads without a limit.
// Mirrors the TypeScript includes-limit test.
func TestIncludesLimit(t *testing.T) {
	if DefaultMaxIncludes != 10000 {
		t.Fatalf("DefaultMaxIncludes = %d", DefaultMaxIncludes)
	}

	bomb := map[string]string{"l21.jsonic": "x:1"}
	for i := 0; i < 21; i++ {
		bomb[fmt.Sprintf("l%d.jsonic", i)] =
			fmt.Sprintf(`a:@"l%d.jsonic",b:@"l%d.jsonic"`, i+1, i+1)
	}

	start := time.Now()
	_, err := limitParser(t, bomb, nil).Parse(`@"l0.jsonic"`)
	code, detail := parseErr(t, err)
	if code != "multisource_includes" || !strings.Contains(detail, "l20.jsonic") {
		t.Fatalf("bomb: %s %q", code, detail)
	}
	if time.Since(start) > 30*time.Second {
		t.Fatalf("bomb took %v", time.Since(start))
	}

	// The count is per top-level parse, across siblings and nesting.
	two := map[string]string{"a.jsonic": `x:@"b.jsonic",y:@"b.jsonic"`, "b.jsonic": "z:1"}
	want := map[string]any{
		"x": map[string]any{"z": float64(1)},
		"y": map[string]any{"z": float64(1)},
	}
	r, err := limitParser(t, two, map[string]any{"maxIncludes": 3}).Parse(`@"a.jsonic"`)
	if err != nil {
		t.Fatal(err)
	}
	assert(t, "max-3", r, want)

	_, err = limitParser(t, two, map[string]any{"maxIncludes": 2}).Parse(`@"a.jsonic"`)
	if code, _ := parseErr(t, err); code != "multisource_includes" {
		t.Fatalf("max-2: %s", code)
	}
	_, err = limitParser(t, two, map[string]any{"maxIncludes": 1}).
		Parse(`p:@"b.jsonic",q:@"b.jsonic"`)
	if code, _ := parseErr(t, err); code != "multisource_includes" {
		t.Fatalf("siblings: %s", code)
	}

	// Each top-level parse starts again from zero.
	j := limitParser(t, two, map[string]any{"maxIncludes": 3})
	for i := 0; i < 3; i++ {
		r, err := j.Parse(`@"a.jsonic"`)
		if err != nil {
			t.Fatalf("parse %d: %v", i, err)
		}
		assert(t, "reset", r, want)
	}
}
