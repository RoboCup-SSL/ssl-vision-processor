package main

import (
	"flag"
	"strings"
	"testing"
)

func TestUsage(t *testing.T) {
	var b strings.Builder
	writeUsage(&b, flag.CommandLine)
	out := b.String()

	for _, want := range []string{
		"set up and calibrate SSL vision processors from a browser",
		"open http://localhost:8080",
		"-readme",
		"  -address string\n",
		`(default ":8080")`,
	} {
		if !strings.Contains(out, want) {
			t.Errorf("usage lacks %q:\n%s", want, out)
		}
	}

	options, development, ok := strings.Cut(out, "\nDevelopment:\n")
	if !ok {
		t.Fatalf("no Development section:\n%s", out)
	}

	if strings.Contains(options, "-openapi") || !strings.Contains(development, "-openapi") {
		t.Errorf("-openapi belongs under Development only:\n%s", out)
	}

	// Every flag is listed once, and none repeats its default by hand.
	flag.VisitAll(func(f *flag.Flag) {
		if n := strings.Count(out, "  -"+f.Name+" ") + strings.Count(out, "  -"+f.Name+"\n"); n != 1 {
			t.Errorf("-%s listed %d times", f.Name, n)
		}
	})

	if strings.Contains(strings.ToLower(out), "default: :8080") || strings.Contains(out, "Default: Info") ||
		strings.Contains(out, "Default: vision.yml") {
		t.Errorf("a default is printed twice:\n%s", out)
	}
}

func TestUsageFollowsTheAddress(t *testing.T) {
	fs := flag.NewFlagSet("x", flag.ContinueOnError)
	fs.String("address", "127.0.0.1:9000", "")

	var b strings.Builder
	writeUsage(&b, fs)

	if !strings.Contains(b.String(), "open http://localhost:9000") {
		t.Errorf("usage ignores the address:\n%s", b.String())
	}
}
