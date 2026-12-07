//go:build embedweb

package main

import (
	"embed"
	"io/fs"
	"net/http"
)

// The production build of web/ (npm run build -- --outDir ../server/cmd/server/web),
// so the executable serves the page and the API on the same port without Node.
//
//go:embed all:web
var webFiles embed.FS

func init() {
	page, err := fs.Sub(webFiles, "web")
	if err != nil {
		panic(err)
	}
	webPage = http.FileServerFS(page)
}
