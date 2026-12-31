//go:build !vibeapi_debug

package webassets

import "embed"

const Directory = "dist"

//go:embed dist
var BuildFS embed.FS

//go:embed dist/index.html
var IndexPage []byte
