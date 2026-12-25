package soundscapes

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
)

func (s *Service) importPortable(ctx context.Context, root string, optimize bool) (*importPlan, error) {
	scene, err := readArchiveJSON[Scene](root, "manifest.json")
	if err != nil {
		return nil, err
	}
	scene.ID = ""
	scene.Revision = ""
	scene.Cover = ""
	scene.Published = false
	assetMap := map[string]string{}
	assetFiles, err := filepath.Glob(filepath.Join(root, "assets", "*.json"))
	if err != nil {
		return nil, err
	}
	sort.Strings(assetFiles)
	for _, metadataPath := range assetFiles {
		metadata, err := readArchiveJSON[Asset](root, filepath.ToSlash(mustRel(root, metadataPath)))
		if err != nil {
			return nil, err
		}
		oldID := metadata.ID
		blob, err := openImportedBlob(root, metadata)
		if err != nil {
			return nil, err
		}
		blobPath := blob.Name()
		if err := blob.Close(); err != nil {
			return nil, err
		}
		metadata.ID = ""
		imported, _, err := s.CreateAssetFromFile(ctx, blobPath, filepath.Base(blobPath), metadata, optimize)
		if err != nil {
			return nil, err
		}
		assetMap[oldID] = imported.ID
	}
	poolMap := map[string]string{}
	poolFiles, err := filepath.Glob(filepath.Join(root, "pools", "*.json"))
	if err != nil {
		return nil, err
	}
	sort.Strings(poolFiles)
	for _, metadataPath := range poolFiles {
		pool, err := readArchiveJSON[Pool](root, filepath.ToSlash(mustRel(root, metadataPath)))
		if err != nil {
			return nil, err
		}
		oldID := pool.ID
		pool.ID = ""
		for i := range pool.Assets {
			mapped, ok := assetMap[pool.Assets[i].Asset]
			if !ok {
				return nil, validationError("pool %q references an asset missing from the archive", oldID)
			}
			pool.Assets[i].Asset = mapped
		}
		imported, err := s.SavePool(ctx, pool)
		if err != nil {
			return nil, err
		}
		poolMap[oldID] = imported.ID
	}
	remapSceneReferences(&scene, assetMap, poolMap)
	plan := &importPlan{root: root, scene: scene}
	cover := filepath.Join(root, "cover.webp")
	if _, err := os.Stat(cover); err == nil {
		plan.coverPath = cover
	} else if !errors.Is(err, fs.ErrNotExist) {
		return nil, err
	}
	return plan, nil
}

func mustRel(root, name string) string {
	relative, err := filepath.Rel(root, name)
	if err != nil {
		return filepath.Base(name)
	}
	return relative
}

func remapSceneReferences(scene *Scene, assets, pools map[string]string) {
	remapSound := func(sound *SoundRef) {
		if sound == nil {
			return
		}
		if sound.Asset != "" {
			sound.Asset = assets[sound.Asset]
		}
		if sound.Pool != "" {
			sound.Pool = pools[sound.Pool]
		}
	}
	for i := range scene.Voices {
		voice := &scene.Voices[i]
		remapSound(voice.Sound)
		for j := range voice.Tracks {
			if voice.Tracks[j].Asset != "" {
				voice.Tracks[j].Asset = assets[voice.Tracks[j].Asset]
			}
		}
		for j := range voice.Scenarios {
			for k := range voice.Scenarios[j].Steps {
				remapSound(voice.Scenarios[j].Steps[k].Sound)
			}
		}
	}
}
