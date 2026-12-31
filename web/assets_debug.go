//go:build vibeapi_debug

package webassets

import "embed"

const Directory = "build/debug"

//go:embed build/debug
var BuildFS embed.FS

//go:embed build/debug/index.html
var IndexPage []byte
