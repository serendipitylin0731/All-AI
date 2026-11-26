//go:build !linux

package core

func residentBytes() uint64 { return 0 }
