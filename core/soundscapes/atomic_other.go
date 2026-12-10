//go:build !windows

package soundscapes

import "os"

func atomicRename(oldPath, newPath string) error {
	return os.Rename(oldPath, newPath)
}
