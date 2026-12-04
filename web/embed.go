package web

import "embed"

// Dist holds the compiled static Web Dashboard bundle served by the Go server.
//go:embed all:dist
var Dist embed.FS
