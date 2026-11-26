package web

import "embed"

//go:embed index.html app.js models.js style.css sw.js manifest.webmanifest icon.svg icon-*.png vendor/*
var Files embed.FS
