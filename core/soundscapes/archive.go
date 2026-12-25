package soundscapes

import (
	"archive/zip"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

const (
	maxArchiveEntries       = 20000
	maxArchiveExpandedBytes = int64(16 << 30)
)

type archiveEntry struct {
	Name string
	Size int64
}

func extractArchive(archivePath, destination string) error {
	file, err := os.Open(archivePath)
	if err != nil {
		return err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return err
	}
	reader, err := zip.NewReader(file, info.Size())
	if err != nil {
		return validationError("invalid ZIP archive: %v", err)
	}
	if len(reader.File) > maxArchiveEntries {
		return validationError("archive contains more than %d entries", maxArchiveEntries)
	}
	seen := map[string]bool{}
	var expanded int64
	for _, entry := range reader.File {
		name, err := safeArchiveName(entry.Name)
		if err != nil {
			return err
		}
		key := strings.ToLower(name)
		if seen[key] {
			return validationError("archive contains duplicate entry %q", name)
		}
		seen[key] = true
		if entry.Mode()&os.ModeSymlink != 0 {
			return validationError("archive entry %q is a symbolic link", name)
		}
		if entry.UncompressedSize64 > uint64(MaxUploadBytes) && !strings.HasSuffix(name, ".json") {
			return validationError("archive entry %q exceeds the audio size limit", name)
		}
		if strings.HasSuffix(name, ".json") && entry.UncompressedSize64 > maxSoundscapeMetadataBytes {
			return validationError("archive metadata entry %q is too large", name)
		}
		if entry.UncompressedSize64 > uint64(maxArchiveExpandedBytes-expanded) {
			return validationError("archive expands beyond %d bytes", maxArchiveExpandedBytes)
		}
		expanded += int64(entry.UncompressedSize64)
		if entry.FileInfo().IsDir() {
			continue
		}
		target := filepath.Join(destination, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(target), 0755); err != nil {
			return err
		}
		if err := extractArchiveFile(entry, target); err != nil {
			return fmt.Errorf("extracting %q: %w", name, err)
		}
	}
	return nil
}

const maxSoundscapeMetadataBytes = uint64(2 << 20)

func safeArchiveName(name string) (string, error) {
	if name == "" || strings.Contains(name, "\\") || strings.HasPrefix(name, "/") || path.IsAbs(name) {
		return "", validationError("archive contains an unsafe path %q", name)
	}
	clean := path.Clean(name)
	if clean == "." || clean == ".." || strings.HasPrefix(clean, "../") || strings.Contains(clean, ":") {
		return "", validationError("archive contains an unsafe path %q", name)
	}
	return clean, nil
}

func extractArchiveFile(entry *zip.File, target string) (returnErr error) {
	source, err := entry.Open()
	if err != nil {
		return err
	}
	defer source.Close()
	file, err := os.OpenFile(target, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	defer func() {
		if closeErr := file.Close(); returnErr == nil {
			returnErr = closeErr
		}
		if returnErr != nil {
			_ = os.Remove(target)
		}
	}()
	written, err := io.Copy(file, io.LimitReader(source, int64(entry.UncompressedSize64)+1))
	if err != nil {
		return err
	}
	if written != int64(entry.UncompressedSize64) {
		return validationError("archive entry length does not match its header")
	}
	return file.Sync()
}

func readArchiveJSON[T any](root, name string) (T, error) {
	var value T
	data, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(name)))
	if err != nil {
		return value, err
	}
	if len(data) > int(maxSoundscapeMetadataBytes) {
		return value, validationError("metadata %q is too large", name)
	}
	if err := json.Unmarshal(data, &value); err != nil {
		return value, validationError("invalid metadata %q: %v", name, err)
	}
	return value, nil
}

func referencedPools(scene Scene) map[string]bool {
	result := map[string]bool{}
	add := func(sound *SoundRef) {
		if sound != nil && sound.Pool != "" {
			result[sound.Pool] = true
		}
	}
	for _, voice := range scene.Voices {
		add(voice.Sound)
		for _, scenario := range voice.Scenarios {
			for _, step := range scenario.Steps {
				add(step.Sound)
			}
		}
	}
	return result
}

func (s *Service) ExportScene(id string, writer io.Writer) (Scene, error) {
	scene, err := s.Store.Scene(id)
	if err != nil {
		return Scene{}, err
	}
	assets, err := s.Store.Assets()
	if err != nil {
		return Scene{}, err
	}
	pools, err := s.Store.Pools()
	if err != nil {
		return Scene{}, err
	}
	usedAssets := referencedAssets(scene, pools)
	usedPools := referencedPools(scene)
	for poolID := range usedPools {
		if _, ok := pools[poolID]; !ok {
			return Scene{}, validationError("pool %q does not exist", poolID)
		}
	}
	archive := zip.NewWriter(writer)
	writeJSONEntry := func(name string, value any) error {
		entry, err := archive.Create(name)
		if err != nil {
			return err
		}
		encoder := json.NewEncoder(entry)
		encoder.SetIndent("", "  ")
		return encoder.Encode(value)
	}
	if err := writeJSONEntry("manifest.json", scene); err != nil {
		return Scene{}, err
	}
	assetIDs := make([]string, 0, len(usedAssets))
	for assetID := range usedAssets {
		assetIDs = append(assetIDs, assetID)
	}
	sort.Strings(assetIDs)
	for _, assetID := range assetIDs {
		asset, ok := assets[assetID]
		if !ok {
			return Scene{}, validationError("asset %q does not exist", assetID)
		}
		if err := writeJSONEntry("assets/"+asset.ID+".json", asset); err != nil {
			return Scene{}, err
		}
		blob, _, err := s.Store.OpenBlob(asset)
		if err != nil {
			return Scene{}, err
		}
		header := &zip.FileHeader{Name: "blobs/" + asset.SHA256[:2] + "/" + asset.SHA256 + asset.Extension, Method: zip.Store}
		header.SetModTime(time.Now().UTC())
		entry, err := archive.CreateHeader(header)
		if err == nil {
			_, err = io.Copy(entry, blob)
		}
		closeErr := blob.Close()
		if err == nil {
			err = closeErr
		}
		if err != nil {
			return Scene{}, err
		}
	}
	poolIDs := make([]string, 0, len(usedPools))
	for poolID := range usedPools {
		poolIDs = append(poolIDs, poolID)
	}
	sort.Strings(poolIDs)
	for _, poolID := range poolIDs {
		if err := writeJSONEntry("pools/"+poolID+".json", pools[poolID]); err != nil {
			return Scene{}, err
		}
	}
	if scene.Cover != "" {
		cover, _, err := s.Store.OpenCover(scene.ID)
		if err != nil {
			return Scene{}, err
		}
		header := &zip.FileHeader{Name: "cover.webp", Method: zip.Store}
		entry, err := archive.CreateHeader(header)
		if err == nil {
			_, err = io.Copy(entry, cover)
		}
		closeErr := cover.Close()
		if err == nil {
			err = closeErr
		}
		if err != nil {
			return Scene{}, err
		}
	}
	if err := archive.Close(); err != nil {
		return Scene{}, err
	}
	return scene, nil
}

func (s *Service) ExportSceneFile(ctx context.Context, id string) (string, string, error) {
	if err := s.Store.ensure(); err != nil {
		return "", "", err
	}
	file, err := os.CreateTemp(filepath.Join(s.Store.root, "exports"), "soundscape-*.bowscape")
	if err != nil {
		return "", "", err
	}
	name := file.Name()
	remove := true
	defer func() {
		_ = file.Close()
		if remove {
			_ = os.Remove(name)
		}
	}()
	scene, err := s.ExportScene(id, file)
	if err != nil {
		return "", "", err
	}
	if err := file.Sync(); err != nil {
		return "", "", err
	}
	if err := file.Close(); err != nil {
		return "", "", err
	}
	if err := ctx.Err(); err != nil {
		return "", "", err
	}
	remove = false
	return name, scene.Name + ".bowscape", nil
}

func openImportedBlob(root string, asset Asset) (*os.File, error) {
	if !validHash(asset.SHA256) {
		return nil, validationError("asset %q has an invalid hash", asset.ID)
	}
	extension := asset.Extension
	if extension == "" {
		matches, err := filepath.Glob(filepath.Join(root, "blobs", asset.SHA256[:2], asset.SHA256+".*"))
		if err != nil || len(matches) != 1 {
			return nil, validationError("asset %q must have exactly one blob", asset.ID)
		}
		extension = filepath.Ext(matches[0])
	}
	if _, ok := supportedExtensions[extension]; !ok {
		return nil, validationError("asset %q has unsupported extension %q", asset.ID, extension)
	}
	file, err := os.Open(filepath.Join(root, "blobs", asset.SHA256[:2], asset.SHA256+extension))
	if errors.Is(err, fs.ErrNotExist) {
		return nil, validationError("asset %q is missing its audio blob", asset.ID)
	}
	return file, err
}

func contentDispositionFilename(name string) string {
	name = strings.ReplaceAll(name, "\"", "'")
	name = strings.ReplaceAll(name, "\r", " ")
	name = strings.ReplaceAll(name, "\n", " ")
	return name
}

func ServeExport(w http.ResponseWriter, name, downloadName string) error {
	file, err := os.Open(name)
	if err != nil {
		return err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return err
	}
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", contentDispositionFilename(downloadName)))
	w.Header().Set("Content-Length", fmt.Sprintf("%d", info.Size()))
	_, err = io.Copy(w, file)
	return err
}
