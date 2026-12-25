package soundscapes

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/navidrome/navidrome/core/ffmpeg"
	"github.com/navidrome/navidrome/model"
)

type AudioProber interface {
	ProbeAudioStream(ctx context.Context, filePath string) (*ffmpeg.AudioProbeResult, error)
}

type Service struct {
	ds     model.DataStore
	Store  *Store
	probe  AudioProber
	jobsMu sync.Mutex
	jobs   map[string]*ImportJob
}

func NewService(ds model.DataStore, store *Store, probe AudioProber) *Service {
	return &Service{ds: ds, Store: store, probe: probe}
}

type Query struct {
	Text   string
	Tags   []string
	Offset int
	Limit  int
}

type Page[T any] struct {
	Items     []T            `json:"items"`
	Total     int            `json:"total"`
	Offset    int            `json:"offset"`
	Limit     int            `json:"limit"`
	TagFacets map[string]int `json:"tagFacets,omitempty"`
}

func normalizeQuery(query Query) Query {
	if query.Offset < 0 {
		query.Offset = 0
	}
	if query.Limit <= 0 {
		query.Limit = 50
	}
	query.Limit = min(query.Limit, 100)
	query.Text = strings.ToLower(strings.TrimSpace(query.Text))
	return query
}

func pageBounds(total int, query Query) (int, int) {
	start := min(query.Offset, total)
	end := min(start+query.Limit, total)
	return start, end
}

func tagsMatch(actual, wanted []string) bool {
	for _, tag := range wanted {
		if !slices.Contains(actual, tag) {
			return false
		}
	}
	return true
}

func textMatch(query string, values ...string) bool {
	if query == "" {
		return true
	}
	for _, value := range values {
		if strings.Contains(strings.ToLower(value), query) {
			return true
		}
	}
	return false
}

func (s *Service) ListAssets(query Query) (Page[Asset], error) {
	query = normalizeQuery(query)
	assets, err := s.Store.Assets()
	if err != nil {
		return Page[Asset]{}, err
	}
	items := make([]Asset, 0, len(assets))
	facets := map[string]int{}
	for _, asset := range assets {
		if !tagsMatch(asset.Tags, query.Tags) || !textMatch(query.Text, asset.Name, asset.Description, asset.Author, strings.Join(asset.Tags, " ")) {
			continue
		}
		items = append(items, asset)
		for _, tag := range asset.Tags {
			facets[tag]++
		}
	}
	sort.Slice(items, func(i, j int) bool {
		return items[i].Name < items[j].Name || (items[i].Name == items[j].Name && items[i].ID < items[j].ID)
	})
	start, end := pageBounds(len(items), query)
	return Page[Asset]{Items: items[start:end], Total: len(items), Offset: query.Offset, Limit: query.Limit, TagFacets: facets}, nil
}

func (s *Service) ListPools(query Query) (Page[Pool], error) {
	query = normalizeQuery(query)
	pools, err := s.Store.Pools()
	if err != nil {
		return Page[Pool]{}, err
	}
	items := make([]Pool, 0, len(pools))
	for _, pool := range pools {
		if tagsMatch(pool.Tags, query.Tags) && textMatch(query.Text, pool.Name, pool.Description, strings.Join(pool.Tags, " ")) {
			items = append(items, pool)
		}
	}
	sort.Slice(items, func(i, j int) bool {
		return items[i].Name < items[j].Name || (items[i].Name == items[j].Name && items[i].ID < items[j].ID)
	})
	start, end := pageBounds(len(items), query)
	return Page[Pool]{Items: items[start:end], Total: len(items), Offset: query.Offset, Limit: query.Limit}, nil
}

func (s *Service) ListScenes(ctx context.Context, query Query, admin bool) (Page[Summary], error) {
	query = normalizeQuery(query)
	scenes, err := s.Store.Scenes()
	if err != nil {
		return Page[Summary]{}, err
	}
	matched := make([]Scene, 0, len(scenes))
	for _, scene := range scenes {
		if !admin && !scene.Published {
			continue
		}
		collection := ""
		if scene.Collection != nil {
			collection = scene.Collection.ID + " " + scene.Collection.Name
		}
		if tagsMatch(scene.Tags, query.Tags) && textMatch(query.Text, scene.Name, scene.Author, scene.Description, collection, strings.Join(scene.Tags, " ")) {
			matched = append(matched, scene)
		}
	}
	sort.Slice(matched, func(i, j int) bool {
		if strings.EqualFold(matched[i].Name, matched[j].Name) {
			return matched[i].ID < matched[j].ID
		}
		return strings.ToLower(matched[i].Name) < strings.ToLower(matched[j].Name)
	})
	start, end := pageBounds(len(matched), query)
	items := make([]Summary, 0, end-start)
	for _, scene := range matched[start:end] {
		manifest, err := s.Resolve(ctx, scene.ID, !admin)
		if err != nil {
			items = append(items, Summary{ID: scene.ID, Revision: scene.Revision, Name: scene.Name, Author: scene.Author,
				Description: scene.Description, Collection: scene.Collection, Tags: scene.Tags, Cover: scene.Cover,
				VoiceCount: len(scene.Voices), Published: scene.Published})
			continue
		}
		items = append(items, manifestSummary(manifest, admin))
	}
	return Page[Summary]{Items: items, Total: len(matched), Offset: query.Offset, Limit: query.Limit}, nil
}

func manifestSummary(manifest Manifest, admin bool) Summary {
	return Summary{
		ID: manifest.ID, Revision: manifest.Revision, Name: manifest.Name, Author: manifest.Author,
		Description: manifest.Description, Collection: manifest.Collection, Tags: manifest.Tags, Cover: manifest.Cover,
		VoiceCount: len(manifest.Voices), TotalAssetBytes: manifest.TotalAssetBytes,
		ReferencedSongCount: manifest.ReferencedSongCount, Available: true,
		UnavailableSongCount: len(manifest.UnavailableSongs), Published: manifest.Published && admin,
	}
}

func (s *Service) CreateAsset(ctx context.Context, filename string, reader io.Reader, metadata Asset) (Asset, bool, error) {
	blob, err := s.Store.SaveBlob(reader, filename)
	if err != nil {
		return Asset{}, false, err
	}
	assets, err := s.Store.Assets()
	if err != nil {
		return Asset{}, false, err
	}
	for _, asset := range assets {
		if asset.SHA256 == blob.SHA256 {
			return asset, true, nil
		}
	}
	now := time.Now().UTC()
	asset := metadata
	asset.ID = uuid.NewString()
	asset.SHA256 = blob.SHA256
	asset.Bytes = blob.Bytes
	asset.Extension = blob.Extension
	asset.Container = strings.TrimPrefix(blob.Extension, ".")
	asset.CreatedAt = now
	asset.UpdatedAt = now
	if err := s.probeAsset(ctx, blob.Path, &asset); err != nil {
		return Asset{}, false, err
	}
	if strings.TrimSpace(asset.Name) == "" {
		asset.Name = strings.TrimSuffix(filename, blob.Extension)
	}
	return asset, false, s.Store.SaveAsset(asset)
}

func (s *Service) probeAsset(ctx context.Context, path string, asset *Asset) error {
	if s.probe == nil {
		return validationError("ffprobe is not configured")
	}
	probeCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	probe, err := s.probe.ProbeAudioStream(probeCtx, path)
	if err != nil {
		return fmt.Errorf("probing soundscape audio: %w", err)
	}
	asset.Codec = probe.Codec
	asset.SampleRate = probe.SampleRate
	asset.Channels = probe.Channels
	asset.DurationMs = probe.DurationMs
	return nil
}

func (s *Service) UpdateAsset(id string, metadata Asset) (Asset, error) {
	current, err := s.Store.Asset(id)
	if err != nil {
		return Asset{}, err
	}
	metadata.ID = current.ID
	metadata.SHA256 = current.SHA256
	metadata.Bytes = current.Bytes
	metadata.Codec = current.Codec
	metadata.Container = current.Container
	metadata.Extension = current.Extension
	metadata.SampleRate = current.SampleRate
	metadata.Channels = current.Channels
	metadata.DurationMs = current.DurationMs
	metadata.CreatedAt = current.CreatedAt
	metadata.UpdatedAt = time.Now().UTC()
	return metadata, s.Store.SaveAsset(metadata)
}

func (s *Service) ReplaceAsset(ctx context.Context, id, filename string, reader io.Reader, confirm bool) (Asset, error) {
	current, err := s.Store.Asset(id)
	if err != nil {
		return Asset{}, err
	}
	usage, err := s.Store.AssetUsage(id)
	if err != nil {
		return Asset{}, err
	}
	if !usage.Empty() && !confirm {
		return Asset{}, ErrInUse
	}
	blob, err := s.Store.SaveBlob(reader, filename)
	if err != nil {
		return Asset{}, err
	}
	current.SHA256 = blob.SHA256
	current.Bytes = blob.Bytes
	current.Extension = blob.Extension
	current.Container = strings.TrimPrefix(blob.Extension, ".")
	current.UpdatedAt = time.Now().UTC()
	if err := s.probeAsset(ctx, blob.Path, &current); err != nil {
		return Asset{}, err
	}
	if err := s.Store.SaveAsset(current); err != nil {
		return Asset{}, err
	}
	for _, summary := range usage.Scenes {
		if err := s.refreshSceneRevision(ctx, summary.ID); err != nil {
			return current, err
		}
	}
	return current, nil
}

func (s *Service) SavePool(ctx context.Context, pool Pool) (Pool, error) {
	current, err := s.Store.Pool(pool.ID)
	creating := errors.Is(err, model.ErrNotFound)
	if err != nil && !creating {
		return Pool{}, err
	}
	now := time.Now().UTC()
	if creating {
		pool.ID = uuid.NewString()
		pool.CreatedAt = now
	} else {
		pool.ID = current.ID
		pool.CreatedAt = current.CreatedAt
	}
	pool.UpdatedAt = now
	if err := s.Store.SavePool(pool); err != nil {
		return Pool{}, err
	}
	usage, err := s.Store.PoolUsage(pool.ID)
	if err != nil {
		return Pool{}, err
	}
	for _, scene := range usage.Scenes {
		if err := s.refreshSceneRevision(ctx, scene.ID); err != nil {
			return Pool{}, err
		}
	}
	return pool, nil
}

func (s *Service) SaveScene(ctx context.Context, scene Scene, baseRevision string) (Scene, error) {
	var current Scene
	var err error
	creating := scene.ID == ""
	if !creating {
		current, err = s.Store.Scene(scene.ID)
		if err != nil {
			return Scene{}, err
		}
	}
	now := time.Now().UTC()
	if creating {
		scene.ID = uuid.NewString()
		scene.CreatedAt = now
	} else {
		scene.CreatedAt = current.CreatedAt
	}
	scene.UpdatedAt = now
	scene.Revision = ""
	scene.FormatVersion = 1
	assets, err := s.Store.Assets()
	if err != nil {
		return Scene{}, err
	}
	pools, err := s.Store.Pools()
	if err != nil {
		return Scene{}, err
	}
	normalized, err := clone(scene)
	if err != nil {
		return Scene{}, err
	}
	normalizeScene(&normalized, pools)
	if err := validateScene(&normalized, assets, pools); err != nil {
		return Scene{}, err
	}
	songs, err := s.resolveSongs(ctx, normalized, false)
	if err != nil {
		return Scene{}, err
	}
	revision, err := playbackRevision(normalized, assets, pools, songs)
	if err != nil {
		return Scene{}, err
	}
	scene.Revision = revision
	if creating {
		err = s.Store.CreateScene(scene)
	} else {
		err = s.Store.UpdateScene(scene, baseRevision)
	}
	return scene, err
}

func (s *Service) DuplicateScene(ctx context.Context, id string) (Scene, error) {
	scene, err := s.Store.Scene(id)
	if err != nil {
		return Scene{}, err
	}
	sourceCover := scene.Cover
	scene.ID = ""
	scene.Name += " (copy)"
	scene.Published = false
	scene.Cover = ""
	duplicate, err := s.SaveScene(ctx, scene, "")
	if err != nil || sourceCover == "" {
		return duplicate, err
	}
	file, _, err := s.Store.OpenCover(id)
	if err != nil {
		return duplicate, err
	}
	err = s.Store.SaveCover(duplicate.ID, file)
	closeErr := file.Close()
	if err == nil {
		err = closeErr
	}
	if err != nil {
		return duplicate, err
	}
	duplicate.Cover = duplicate.ID
	return s.SaveScene(ctx, duplicate, duplicate.Revision)
}

func (s *Service) refreshSceneRevision(ctx context.Context, id string) error {
	scene, err := s.Store.Scene(id)
	if err != nil {
		return err
	}
	base := scene.Revision
	scene.Revision = ""
	assets, err := s.Store.Assets()
	if err != nil {
		return err
	}
	pools, err := s.Store.Pools()
	if err != nil {
		return err
	}
	normalized, err := clone(scene)
	if err != nil {
		return err
	}
	normalizeScene(&normalized, pools)
	songs, err := s.resolveSongs(ctx, normalized, false)
	if err != nil {
		return err
	}
	scene.Revision, err = playbackRevision(normalized, assets, pools, songs)
	if err != nil {
		return err
	}
	return s.Store.UpdateScene(scene, base)
}

func (s *Service) Resolve(ctx context.Context, id string, publishedOnly bool) (Manifest, error) {
	scene, err := s.Store.Scene(id)
	if err != nil {
		return Manifest{}, err
	}
	if publishedOnly && !scene.Published {
		return Manifest{}, model.ErrNotFound
	}
	return s.ResolveScene(ctx, scene)
}

func (s *Service) ResolveScene(ctx context.Context, scene Scene) (Manifest, error) {
	assets, err := s.Store.Assets()
	if err != nil {
		return Manifest{}, err
	}
	pools, err := s.Store.Pools()
	if err != nil {
		return Manifest{}, err
	}
	normalizeScene(&scene, pools)
	if err := validateScene(&scene, assets, pools); err != nil {
		return Manifest{}, err
	}
	songs, err := s.resolveSongs(ctx, scene, true)
	if err != nil {
		return Manifest{}, err
	}
	scene.Revision, err = playbackRevision(scene, assets, pools, songs)
	if err != nil {
		return Manifest{}, err
	}
	usedAssets := referencedAssets(scene, pools)
	resolvedAssets := map[string]ResolvedAsset{}
	var totalBytes int64
	for assetID := range usedAssets {
		asset := assets[assetID]
		resolvedAssets[assetID] = ResolvedAsset{ID: asset.ID, SHA256: asset.SHA256, Bytes: asset.Bytes,
			Codec: asset.Codec, Container: asset.Container, SampleRate: asset.SampleRate,
			Channels: asset.Channels, DurationMs: asset.DurationMs, Loop: asset.Loop}
		totalBytes += asset.Bytes
	}
	if len(resolvedAssets) > maxSceneAssets {
		return Manifest{}, validationError("scene references more than %d assets", maxSceneAssets)
	}
	usedPools := referencedPools(scene)
	resolvedPools := map[string]Pool{}
	for id := range usedPools {
		pool := pools[id]
		pool.CreatedAt = time.Time{}
		pool.UpdatedAt = time.Time{}
		resolvedPools[id] = pool
	}
	unavailable := unavailableSongs(scene, songs)
	filterSceneSongs(&scene, songs)
	return Manifest{Scene: scene, Assets: resolvedAssets, Pools: resolvedPools, Songs: songs,
		UnavailableSongs: unavailable, TotalAssetBytes: totalBytes, ReferencedSongCount: len(songs)}, nil
}

func (s *Service) resolveSongs(ctx context.Context, scene Scene, skipUnavailable bool) (map[string]Song, error) {
	ids := map[string]bool{}
	for _, voice := range scene.Voices {
		for _, track := range voice.Tracks {
			if track.Song != "" {
				ids[track.Song] = true
			}
		}
	}
	songs := map[string]Song{}
	if len(ids) == 0 {
		return songs, nil
	}
	if s.ds == nil {
		return nil, errors.New("soundscape song repository is not configured")
	}
	for id := range ids {
		mediaFile, err := s.ds.MediaFile().Get(ctx, id)
		if errors.Is(err, model.ErrNotFound) && skipUnavailable {
			continue
		}
		if errors.Is(err, model.ErrNotFound) {
			return nil, validationError("song %q was not found or is not accessible", id)
		}
		if err != nil {
			return nil, err
		}
		version := strconv.FormatInt(mediaFile.UpdatedAt.UnixNano(), 10) + ":" + strconv.FormatInt(mediaFile.Size, 10)
		songs[id] = Song{
			ReplayGain: ReplayGain{TrackGain: mediaFile.RGTrackGain, AlbumGain: mediaFile.RGAlbumGain,
				TrackPeak: mediaFile.RGTrackPeak, AlbumPeak: mediaFile.RGAlbumPeak},
			ID: mediaFile.ID, Title: mediaFile.Title, Artist: mediaFile.Artist, Album: mediaFile.Album,
			AlbumID: mediaFile.AlbumID, CoverArt: mediaFile.AlbumID, Duration: mediaFile.Duration, Size: mediaFile.Size,
			Suffix: mediaFile.Suffix, ContentType: mediaFile.ContentType(), FileVersion: version}
	}
	return songs, nil
}

func unavailableSongs(scene Scene, songs map[string]Song) []UnavailableSong {
	seen := map[string]bool{}
	result := []UnavailableSong{}
	for _, voice := range scene.Voices {
		for _, track := range voice.Tracks {
			if track.Song != "" && !seen[track.Song] {
				seen[track.Song] = true
				if _, ok := songs[track.Song]; !ok {
					result = append(result, UnavailableSong{ID: track.Song, Reason: "not found or not accessible"})
				}
			}
		}
	}
	sort.Slice(result, func(i, j int) bool { return result[i].ID < result[j].ID })
	return result
}

func filterSceneSongs(scene *Scene, songs map[string]Song) {
	for i := range scene.Voices {
		if scene.Voices[i].Kind != "music" {
			continue
		}
		tracks := scene.Voices[i].Tracks[:0]
		for _, track := range scene.Voices[i].Tracks {
			if track.Song == "" {
				tracks = append(tracks, track)
				continue
			}
			if _, ok := songs[track.Song]; ok {
				tracks = append(tracks, track)
			}
		}
		scene.Voices[i].Tracks = tracks
	}
}

func referencedAssets(scene Scene, pools map[string]Pool) map[string]bool {
	result := map[string]bool{}
	addSound := func(sound *SoundRef) {
		if sound == nil {
			return
		}
		if sound.Asset != "" {
			result[sound.Asset] = true
		}
		if sound.Pool != "" {
			for _, ref := range pools[sound.Pool].Assets {
				result[ref.Asset] = true
			}
		}
	}
	for _, voice := range scene.Voices {
		addSound(voice.Sound)
		for _, track := range voice.Tracks {
			if track.Asset != "" {
				result[track.Asset] = true
			}
		}
		for _, scenario := range voice.Scenarios {
			for _, step := range scenario.Steps {
				addSound(step.Sound)
			}
		}
	}
	return result
}

type songVersion struct {
	ID      string
	Version string
}

func playbackRevision(scene Scene, assets map[string]Asset, pools map[string]Pool, songs map[string]Song) (string, error) {
	scene.Revision = ""
	scene.CreatedAt = time.Time{}
	scene.UpdatedAt = time.Time{}
	used := referencedAssets(scene, pools)
	assetHashes := map[string]string{}
	for id := range used {
		asset, ok := assets[id]
		if !ok {
			return "", validationError("asset %q does not exist", id)
		}
		assetHashes[id] = asset.SHA256
	}
	usedPools := map[string]Pool{}
	for _, voice := range scene.Voices {
		if voice.Sound != nil && voice.Sound.Pool != "" {
			usedPools[voice.Sound.Pool] = pools[voice.Sound.Pool]
		}
		for _, scenario := range voice.Scenarios {
			for _, step := range scenario.Steps {
				if step.Sound != nil && step.Sound.Pool != "" {
					usedPools[step.Sound.Pool] = pools[step.Sound.Pool]
				}
			}
		}
	}
	for id, pool := range usedPools {
		pool.CreatedAt = time.Time{}
		pool.UpdatedAt = time.Time{}
		usedPools[id] = pool
	}
	versions := make([]songVersion, 0, len(songs))
	for _, song := range songs {
		versions = append(versions, songVersion{ID: song.ID, Version: song.FileVersion})
	}
	sort.Slice(versions, func(i, j int) bool { return versions[i].ID < versions[j].ID })
	data, err := json.Marshal(struct {
		Scene  Scene
		Pools  map[string]Pool
		Assets map[string]string
		Songs  []songVersion
	}{scene, usedPools, assetHashes, versions})
	if err != nil {
		return "", err
	}
	hash := sha256.Sum256(data)
	return hex.EncodeToString(hash[:]), nil
}

func (s *Service) PublishedAsset(hash string) (Asset, error) {
	if !validHash(hash) {
		return Asset{}, validationError("invalid asset hash")
	}
	assets, err := s.Store.Assets()
	if err != nil {
		return Asset{}, err
	}
	scenes, err := s.Store.Scenes()
	if err != nil {
		return Asset{}, err
	}
	for _, asset := range assets {
		if asset.SHA256 != hash {
			continue
		}
		usage, err := s.Store.AssetUsage(asset.ID)
		if err != nil {
			return Asset{}, err
		}
		for _, used := range usage.Scenes {
			if scene, ok := scenes[used.ID]; ok && scene.Published {
				if err := validateAsset(asset); err != nil {
					return Asset{}, err
				}
				return asset, nil
			}
		}
	}
	return Asset{}, model.ErrNotFound
}

func (s *Service) SetCover(ctx context.Context, id string, reader io.Reader) (Scene, error) {
	scene, err := s.Store.Scene(id)
	if err != nil {
		return Scene{}, err
	}
	if err := s.Store.SaveCover(id, reader); err != nil {
		return Scene{}, err
	}
	scene.Cover = id
	return s.SaveScene(ctx, scene, scene.Revision)
}

func (s *Service) RemoveCover(ctx context.Context, id string) (Scene, error) {
	scene, err := s.Store.Scene(id)
	if err != nil {
		return Scene{}, err
	}
	if err := s.Store.DeleteCover(id); err != nil {
		return Scene{}, err
	}
	scene.Cover = ""
	return s.SaveScene(ctx, scene, scene.Revision)
}
