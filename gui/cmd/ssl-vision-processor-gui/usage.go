package main

import (
	"flag"
	"fmt"
	"io"
	"strings"
)

// Flags for building the project, listed apart from the user's.
var developmentFlags = map[string]bool{"openapi": true}

func init() {
	flag.Usage = func() { writeUsage(flag.CommandLine.Output(), flag.CommandLine) }
}

// writeUsage is -h: what the program is, where to open it, then the flags.
func writeUsage(w io.Writer, fs *flag.FlagSet) {
	port := "8080"
	if f := fs.Lookup("address"); f != nil {
		if _, p, ok := strings.Cut(f.Value.String(), ":"); ok && p != "" {
			port = p
		}
	}

	fmt.Fprintf(w, `ssl-vision-processor-gui: set up and calibrate SSL vision processors from a browser.

Usage: ssl-vision-processor-gui [options]

Once it's running, open http://localhost:%s. -readme prints the user guide
(also: man ssl-vision-processor-gui).

Options:
`, port)
	writeFlags(w, fs, false)
	fmt.Fprintln(w, "\nDevelopment:")
	writeFlags(w, fs, true)
}

// writeFlags lists the user's flags, or the development ones, in
// flag.PrintDefaults' format.
func writeFlags(w io.Writer, fs *flag.FlagSet, development bool) {
	fs.VisitAll(func(f *flag.Flag) {
		if developmentFlags[f.Name] != development {
			return
		}

		name, usage := flag.UnquoteUsage(f)
		line := "  -" + f.Name
		if name != "" {
			line += " " + name
		}

		fmt.Fprintf(w, "%s\n    \t%s", line, strings.ReplaceAll(usage, "\n", "\n    \t"))

		if f.DefValue != "" && f.DefValue != "false" {
			fmt.Fprintf(w, " (default %q)", f.DefValue)
		}

		fmt.Fprintln(w)
	})
}
