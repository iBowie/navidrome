package soundscapes

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/gen2brain/webp"
	"github.com/navidrome/navidrome/model"
)

const (
	MaxUploadBytes = int64(512 << 20)
	MaxCoverBytes  = int64(10 << 20)
	indexTTL       = 2 * time.Second
)

var (
	ErrConflict = errors.New("soundscape revision conflict")
	ErrInUse    = errors.New("soundscape resource is in use")
)

type index struct {
	loadedAt time.Time
	assets   map[string]Asset
	pools    map[string]Pool
	scenes   map[string]Scene
}

type Store struct {
	root string
	mu   sync.Mutex
	once sync.Once
	err  error
	view *index
	now  func() time.Time
}

func NewStore(root string) *Store {
	store := &Store{root: root, now: time.Now}
	_ = store.ensure()
	return store
}

func (s *Store) ensure() error {
	s.once.Do(func() {
		for _, dir := range []string{"assets", "pools", "scenes", "covers", "blobs", "incoming", "exports"} {
			if err := os.MkdirAll(filepath.Join(s.root, dir), 0755); err != nil {
				s.err = err
				return
			}
		}
		entries, err := os.ReadDir(filepath.Join(s.root, "incoming"))
		if err != nil {
			s.err = err
			return
		}
		for _, entry := range entries {
			if err := os.RemoveAll(filepath.Join(s.root, "incoming", entry.Name())); err != nil {
				s.err = err
				return
			}
		}
	})
	return s.err
}

func (s *Store) path(kind, id, extension string) string {
	return filepath.Join(s.root, kind, id+extension)
}

func (s *Store) load() (*index, error) {
	if err := s.ensure(); err != nil {
		return nil, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.view != nil && s.now().Sub(s.view.loadedAt) < indexTTL {
		return s.view, nil
	}
	view := &index{loadedAt: s.now()}
	var err error
	if view.assets, err = readJSONDir[Asset](s.path("assets", "", "")); err != nil {
		return nil, err
	}
	if view.pools, err = readJSONDir[Pool](s.path("pools", "", "")); err != nil {
		return nil, err
	}
	if view.scenes, err = readJSONDir[Scene](s.path("scenes", "", "")); err != nil {
		return nil, err
	}
	s.view = view
	return view, nil
}

func (s *Store) invalidate() {
	s.mu.Lock()
	s.view = nil
	s.mu.Unlock()
}

func readJSONDir[T any](dir string) (map[string]T, error) {
	result := map[string]T{}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".json") {
			continue
		}
		id := strings.TrimSuffix(entry.Name(), ".json")
		if !validUUID(id) {
			continue
		}
		data, err := os.ReadFile(filepath.Join(dir, entry.Name()))
		if err != nil {
			return nil, err
		}
		var value T
		if err := json.Unmarshal(data, &value); err != nil {
			return nil, fmt.Errorf("reading soundscape %s/%s: %w", filepath.Base(dir), entry.Name(), err)
		}
		result[id] = value
	}
	return result, nil
}

func clone[T any](value T) (T, error) {
	data, err := json.Marshal(value)
	if err != nil {
		return value, err
	}
	var copy T
	err = json.Unmarshal(data, &copy)
	return copy, err
}

func writeJSON(path string, value any) error {
	data, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		return err
	}
	return writeAtomic(path, data, 0600)
}

func writeAtomic(path string, data []byte, perm fs.FileMode) error {
	if err := os.MkdirAll(filepath.Dir(path), 0755); err != nil {
		return err
	}
	file, err := os.CreateTemp(filepath.Dir(path), ".soundscape-*.tmp")
	if err != nil {
		return err
	}
	tmp := file.Name()
	defer os.Remove(tmp)
	if _, err = file.Write(data); err == nil {
		err = file.Sync()
	}
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	if err = os.Chmod(tmp, perm); err != nil {
		return err
	}
	return atomicRename(tmp, path)
}

func (s *Store) Assets() (map[string]Asset, error) {
	view, err := s.load()
	if err != nil {
		return nil, err
	}
	return clone(view.assets)
}

func (s *Store) Pools() (map[string]Pool, error) {
	view, err := s.load()
	if err != nil {
		return nil, err
	}
	return clone(view.pools)
}

func (s *Store) Scenes() (map[string]Scene, error) {
	view, err := s.load()
	if err != nil {
		return nil, err
	}
	return clone(view.scenes)
}

func (s *Store) Asset(id string) (Asset, error) {
	if !validUUID(id) {
		return Asset{}, model.ErrNotFound
	}
	view, err := s.load()
	if err != nil {
		return Asset{}, err
	}
	asset, ok := view.assets[id]
	if !ok {
		return Asset{}, model.ErrNotFound
	}
	return clone(asset)
}

func (s *Store) Pool(id string) (Pool, error) {
	if !validUUID(id) {
		return Pool{}, model.ErrNotFound
	}
	view, err := s.load()
	if err != nil {
		return Pool{}, err
	}
	pool, ok := view.pools[id]
	if !ok {
		return Pool{}, model.ErrNotFound
	}
	return clone(pool)
}

func (s *Store) Scene(id string) (Scene, error) {
	if !validUUID(id) {
		return Scene{}, model.ErrNotFound
	}
	view, err := s.load()
	if err != nil {
		return Scene{}, err
	}
	scene, ok := view.scenes[id]
	if !ok {
		return Scene{}, model.ErrNotFound
	}
	return clone(scene)
}

func (s *Store) SaveAsset(asset Asset) error {
	if err := validateAsset(asset); err != nil {
		return err
	}
	if err := writeJSON(s.path("assets", asset.ID, ".json"), asset); err != nil {
		return err
	}
	s.invalidate()
	return nil
}

func (s *Store) SavePool(pool Pool) error {
	assets, err := s.Assets()
	if err != nil {
		return err
	}
	if err := validatePool(pool, assets); err != nil {
		return err
	}
	if err := writeJSON(s.path("pools", pool.ID, ".json"), pool); err != nil {
		return err
	}
	s.invalidate()
	return nil
}

func (s *Store) CreateScene(scene Scene) error {
	if err := s.ensure(); err != nil {
		return err
	}
	path := s.path("scenes", scene.ID, ".json")
	if _, err := os.Stat(path); err == nil {
		return ErrConflict
	} else if !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	return s.writeScene(path, scene)
}

func (s *Store) UpdateScene(scene Scene, baseRevision string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	path := s.path("scenes", scene.ID, ".json")
	data, err := os.ReadFile(path)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return model.ErrNotFound
		}
		return err
	}
	var current Scene
	if err := json.Unmarshal(data, &current); err != nil {
		return err
	}
	if baseRevision == "" || current.Revision != baseRevision {
		return ErrConflict
	}
	if err := writeJSON(path, scene); err != nil {
		return err
	}
	s.view = nil
	return nil
}

func (s *Store) writeScene(path string, scene Scene) error {
	if err := writeJSON(path, scene); err != nil {
		return err
	}
	s.invalidate()
	return nil
}

func (s *Store) DeleteScene(id string) error {
	if !validUUID(id) {
		return model.ErrNotFound
	}
	if err := os.Remove(s.path("scenes", id, ".json")); err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return model.ErrNotFound
		}
		return err
	}
	if err := os.Remove(s.path("covers", id, ".webp")); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	s.invalidate()
	return nil
}

func (s *Store) DeleteAsset(id string) error {
	usage, err := s.AssetUsage(id)
	if err != nil {
		return err
	}
	if !usage.Empty() {
		return ErrInUse
	}
	if err := os.Remove(s.path("assets", id, ".json")); err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return model.ErrNotFound
		}
		return err
	}
	s.invalidate()
	return nil
}

func (s *Store) DeletePool(id string) error {
	usage, err := s.PoolUsage(id)
	if err != nil {
		return err
	}
	if !usage.Empty() {
		return ErrInUse
	}
	if err := os.Remove(s.path("pools", id, ".json")); err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return model.ErrNotFound
		}
		return err
	}
	s.invalidate()
	return nil
}

func (s *Store) AssetUsage(id string) (Usage, error) {
	view, err := s.load()
	if err != nil {
		return Usage{}, err
	}
	if _, ok := view.assets[id]; !ok {
		return Usage{}, model.ErrNotFound
	}
	usage := Usage{}
	usedPools := map[string]bool{}
	for _, pool := range view.pools {
		for _, ref := range pool.Assets {
			if ref.Asset == id {
				usedPools[pool.ID] = true
				usage.Pools = append(usage.Pools, poolSummary(pool))
				break
			}
		}
	}
	for _, scene := range view.scenes {
		if sceneUsesAsset(scene, id, usedPools) {
			usage.Scenes = append(usage.Scenes, sceneSummary(scene, view.assets))
		}
	}
	sortSummaries(usage.Pools)
	sortSummaries(usage.Scenes)
	return usage, nil
}

func (s *Store) PoolUsage(id string) (Usage, error) {
	view, err := s.load()
	if err != nil {
		return Usage{}, err
	}
	if _, ok := view.pools[id]; !ok {
		return Usage{}, model.ErrNotFound
	}
	usage := Usage{}
	for _, scene := range view.scenes {
		if sceneUsesPool(scene, id) {
			usage.Scenes = append(usage.Scenes, sceneSummary(scene, view.assets))
		}
	}
	sortSummaries(usage.Scenes)
	return usage, nil
}

func sceneUsesAsset(scene Scene, id string, pools map[string]bool) bool {
	for _, voice := range scene.Voices {
		if voice.Sound != nil && (voice.Sound.Asset == id || pools[voice.Sound.Pool]) {
			return true
		}
		for _, track := range voice.Tracks {
			if track.Asset == id {
				return true
			}
		}
		for _, scenario := range voice.Scenarios {
			for _, step := range scenario.Steps {
				if step.Sound != nil && (step.Sound.Asset == id || pools[step.Sound.Pool]) {
					return true
				}
			}
		}
	}
	return false
}

func sceneUsesPool(scene Scene, id string) bool {
	for _, voice := range scene.Voices {
		if voice.Sound != nil && voice.Sound.Pool == id {
			return true
		}
		for _, scenario := range voice.Scenarios {
			for _, step := range scenario.Steps {
				if step.Sound != nil && step.Sound.Pool == id {
					return true
				}
			}
		}
	}
	return false
}

func poolSummary(pool Pool) Summary {
	return Summary{ID: pool.ID, Name: pool.Name, Tags: pool.Tags, VoiceCount: len(pool.Assets)}
}

func sceneSummary(scene Scene, assets map[string]Asset) Summary {
	unique := map[string]bool{}
	songs := map[string]bool{}
	for _, voice := range scene.Voices {
		if voice.Sound != nil && voice.Sound.Asset != "" {
			unique[voice.Sound.Asset] = true
		}
		for _, track := range voice.Tracks {
			if track.Asset != "" {
				unique[track.Asset] = true
			}
			if track.Song != "" {
				songs[track.Song] = true
			}
		}
		for _, scenario := range voice.Scenarios {
			for _, step := range scenario.Steps {
				if step.Sound != nil && step.Sound.Asset != "" {
					unique[step.Sound.Asset] = true
				}
			}
		}
	}
	var bytes int64
	for id := range unique {
		bytes += assets[id].Bytes
	}
	return Summary{
		ID: scene.ID, Revision: scene.Revision, Name: scene.Name, Author: scene.Author,
		Description: scene.Description, Collection: scene.Collection, Tags: scene.Tags, Cover: scene.Cover,
		VoiceCount: len(scene.Voices), TotalAssetBytes: bytes, ReferencedSongCount: len(songs), Available: true, Published: scene.Published,
	}
}

func sortSummaries(items []Summary) {
	sort.Slice(items, func(i, j int) bool {
		if strings.EqualFold(items[i].Name, items[j].Name) {
			return items[i].ID < items[j].ID
		}
		return strings.ToLower(items[i].Name) < strings.ToLower(items[j].Name)
	})
}

type BlobInfo struct {
	SHA256    string
	Bytes     int64
	Extension string
	Path      string
}

func (s *Store) SaveBlob(reader io.Reader, filename string) (BlobInfo, error) {
	if err := s.ensure(); err != nil {
		return BlobInfo{}, err
	}
	extension := strings.ToLower(filepath.Ext(filename))
	if _, ok := supportedExtensions[extension]; !ok {
		return BlobInfo{}, validationError("unsupported audio extension %q", extension)
	}
	file, err := os.CreateTemp(filepath.Join(s.root, "incoming"), "upload-*.part")
	if err != nil {
		return BlobInfo{}, err
	}
	tmp := file.Name()
	defer os.Remove(tmp)
	hash := sha256.New()
	written, copyErr := io.Copy(io.MultiWriter(file, hash), io.LimitReader(reader, MaxUploadBytes+1))
	if written > MaxUploadBytes {
		file.Close()
		return BlobInfo{}, validationError("audio upload exceeds %d bytes", MaxUploadBytes)
	}
	if copyErr == nil {
		copyErr = file.Sync()
	}
	if closeErr := file.Close(); copyErr == nil {
		copyErr = closeErr
	}
	if copyErr != nil {
		return BlobInfo{}, copyErr
	}
	if written == 0 {
		return BlobInfo{}, validationError("audio upload is empty")
	}
	info := BlobInfo{SHA256: hex.EncodeToString(hash.Sum(nil)), Bytes: written, Extension: extension}
	info.Path = filepath.Join(s.root, "blobs", info.SHA256[:2], info.SHA256+extension)
	if stat, err := os.Stat(info.Path); err == nil {
		if stat.Size() != written {
			return BlobInfo{}, fmt.Errorf("existing soundscape blob has the wrong length: %s", info.SHA256)
		}
		return info, nil
	} else if !errors.Is(err, fs.ErrNotExist) {
		return BlobInfo{}, err
	}
	if err := os.MkdirAll(filepath.Dir(info.Path), 0755); err != nil {
		return BlobInfo{}, err
	}
	if err := atomicRename(tmp, info.Path); err != nil {
		return BlobInfo{}, err
	}
	return info, nil
}

func (s *Store) OpenBlob(asset Asset) (*os.File, fs.FileInfo, error) {
	if !validHash(asset.SHA256) {
		return nil, nil, validationError("invalid asset hash")
	}
	if _, ok := supportedExtensions[asset.Extension]; !ok {
		return nil, nil, validationError("invalid asset extension")
	}
	path := filepath.Join(s.root, "blobs", asset.SHA256[:2], asset.SHA256+asset.Extension)
	file, err := os.Open(path)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return nil, nil, model.ErrNotFound
		}
		return nil, nil, err
	}
	info, err := file.Stat()
	if err != nil {
		file.Close()
		return nil, nil, err
	}
	if info.Size() != asset.Bytes {
		file.Close()
		return nil, nil, fmt.Errorf("soundscape blob length does not match metadata: %s", asset.SHA256)
	}
	return file, info, nil
}

func (s *Store) SaveCover(id string, reader io.Reader) error {
	if !validUUID(id) {
		return model.ErrNotFound
	}
	data, err := io.ReadAll(io.LimitReader(reader, MaxCoverBytes+1))
	if err != nil {
		return err
	}
	if len(data) > int(MaxCoverBytes) {
		return validationError("cover exceeds %d bytes", MaxCoverBytes)
	}
	var picture image.Image
	if len(data) >= 12 && string(data[:4]) == "RIFF" && string(data[8:12]) == "WEBP" {
		picture, err = webp.Decode(bytes.NewReader(data))
	} else {
		var format string
		picture, format, err = image.Decode(bytes.NewReader(data))
		if err == nil && format != "jpeg" && format != "png" && format != "gif" {
			err = fmt.Errorf("unsupported image format %q", format)
		}
	}
	if err != nil {
		return validationError("cover must be a valid JPEG, PNG, GIF, or WebP image: %v", err)
	}
	var output bytes.Buffer
	if err := webp.Encode(&output, picture, webp.Options{Quality: 85}); err != nil {
		return err
	}
	return writeAtomic(s.path("covers", id, ".webp"), output.Bytes(), 0600)
}

func (s *Store) OpenCover(id string) (*os.File, fs.FileInfo, error) {
	if !validUUID(id) {
		return nil, nil, model.ErrNotFound
	}
	file, err := os.Open(s.path("covers", id, ".webp"))
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return nil, nil, model.ErrNotFound
		}
		return nil, nil, err
	}
	info, err := file.Stat()
	if err != nil {
		file.Close()
		return nil, nil, err
	}
	return file, info, nil
}

func (s *Store) DeleteCover(id string) error {
	if err := os.Remove(s.path("covers", id, ".webp")); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	return nil
}
