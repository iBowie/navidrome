package soundscapes

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"unicode"

	"github.com/gen2brain/webp"
)

type legacyDescriptor struct {
	Name               string        `json:"name"`
	Artist             string        `json:"artist"`
	Volume             Range         `json:"volume"`
	Pan                Range         `json:"pan"`
	Pitch              Range         `json:"pitch"`
	IgnorePan          bool          `json:"ignorePan"`
	InitialDelay       Range         `json:"initialDelay"`
	Repeat             *legacyRepeat `json:"repeat"`
	ExcludeFromPlaying bool          `json:"excludeFromPlaying"`
}

type legacyRepeat struct {
	MinSeconds float64 `json:"minSeconds"`
	MaxSeconds float64 `json:"maxSeconds"`
}

type legacyScene struct {
	UniqueID string   `json:"uniqueId"`
	Name     string   `json:"name"`
	Author   string   `json:"author"`
	Tags     []string `json:"tags"`
}

type legacyPack struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Author string `json:"author"`
}

type legacyScenario struct {
	Name   string   `json:"name"`
	Weight float64  `json:"weight"`
	Nodes  []string `json:"nodes"`
}

type legacyScript struct {
	legacyDescriptor
	Scenarios []legacyScenario `json:"scenarios"`
}

type legacyImporter struct {
	service  *Service
	ctx      context.Context
	root     string
	optimize bool
	pack     legacyPack
	assetIDs map[string]string
	poolIDs  map[string]string
}

func (s *Service) importLegacy(ctx context.Context, root string, optimize bool) ([]*importPlan, error) {
	packRoot, err := findLegacyPackRoot(root)
	if err != nil {
		return nil, err
	}
	pack, err := readArchiveJSON[legacyPack](packRoot, "pack.json")
	if err != nil {
		return nil, err
	}
	importer := &legacyImporter{service: s, ctx: ctx, root: packRoot, optimize: optimize, pack: pack,
		assetIDs: map[string]string{}, poolIDs: map[string]string{}}
	scenePaths := []string{}
	err = filepath.WalkDir(packRoot, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if entry.IsDir() && entry.Name() == "common" && path != packRoot {
			return filepath.SkipDir
		}
		if !entry.IsDir() && entry.Name() == "soundscape.json" {
			scenePaths = append(scenePaths, path)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	if len(scenePaths) == 0 {
		return nil, validationError("legacy archive contains no soundscape.json files")
	}
	sort.Strings(scenePaths)
	plans := make([]*importPlan, 0, len(scenePaths))
	for _, scenePath := range scenePaths {
		plan, err := importer.importScene(scenePath)
		if err != nil {
			return nil, fmt.Errorf("importing %s: %w", filepath.Base(filepath.Dir(scenePath)), err)
		}
		plans = append(plans, plan)
	}
	return plans, nil
}

func findLegacyPackRoot(root string) (string, error) {
	if _, err := os.Stat(filepath.Join(root, "pack.json")); err == nil {
		return root, nil
	}
	entries, err := os.ReadDir(root)
	if err != nil {
		return "", err
	}
	for _, entry := range entries {
		if entry.IsDir() {
			candidate := filepath.Join(root, entry.Name())
			if _, err := os.Stat(filepath.Join(candidate, "pack.json")); err == nil {
				return candidate, nil
			}
		}
	}
	return "", validationError("archive is neither a .bowscape nor a legacy pack with pack.json")
}

func (i *legacyImporter) importScene(scenePath string) (*importPlan, error) {
	value, _, err := loadLegacyValue(i.root, scenePath, 0)
	if err != nil {
		return nil, err
	}
	var metadata legacyScene
	if err := decodeLegacyMap(value, &metadata); err != nil {
		return nil, err
	}
	if metadata.Name == "" {
		return nil, validationError("scene name is required")
	}
	scene := Scene{Name: metadata.Name, Author: metadata.Author, Tags: metadata.Tags, Published: false, Voices: []Voice{}}
	if scene.Author == "" {
		scene.Author = i.pack.Author
	}
	if i.pack.ID != "" || i.pack.Name != "" {
		scene.Collection = &Collection{ID: i.pack.ID, Name: i.pack.Name}
	}
	if metadata.UniqueID == "" {
		metadata.UniqueID = filepath.ToSlash(mustRel(i.root, scenePath))
	}
	sceneDir := filepath.Dir(scenePath)
	for _, kind := range []string{"ambient", "sounds", "scenarios", "music"} {
		files, err := legacyJSONFiles(filepath.Join(sceneDir, kind))
		if err != nil {
			return nil, err
		}
		for _, descriptorPath := range files {
			var voices []Voice
			switch kind {
			case "ambient":
				voices, err = i.ambientVoice(metadata.UniqueID, sceneDir, descriptorPath)
			case "sounds":
				voices, err = i.oneShotVoice(metadata.UniqueID, sceneDir, descriptorPath)
			case "scenarios":
				voices, err = i.scriptVoice(metadata.UniqueID, sceneDir, descriptorPath)
			case "music":
				voices, err = i.musicVoice(metadata.UniqueID, sceneDir, descriptorPath)
			}
			if err != nil {
				return nil, fmt.Errorf("%s: %w", filepath.Base(descriptorPath), err)
			}
			scene.Voices = append(scene.Voices, voices...)
		}
	}
	plan := &importPlan{root: i.root, scene: scene}
	cover, err := legacyCover(sceneDir)
	if err != nil {
		return nil, err
	}
	plan.coverPath = cover
	return plan, nil
}

func legacyJSONFiles(directory string) ([]string, error) {
	entries, err := os.ReadDir(directory)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	files := []string{}
	for _, entry := range entries {
		if !entry.IsDir() && strings.EqualFold(filepath.Ext(entry.Name()), ".json") {
			files = append(files, filepath.Join(directory, entry.Name()))
		}
	}
	sort.Strings(files)
	return files, nil
}

func (i *legacyImporter) descriptor(path string) (legacyDescriptor, string, error) {
	value, source, err := loadLegacyValue(i.root, path, 0)
	if err != nil {
		return legacyDescriptor{}, "", err
	}
	var descriptor legacyDescriptor
	if err := decodeLegacyMap(value, &descriptor); err != nil {
		return legacyDescriptor{}, "", err
	}
	return descriptor, source, nil
}

func (i *legacyImporter) ambientVoice(sceneID, sceneDir, path string) ([]Voice, error) {
	descriptor, source, err := i.descriptor(path)
	if err != nil {
		return nil, err
	}
	asset, err := i.importAsset(source, descriptor)
	if err != nil {
		return nil, err
	}
	key := legacyVoiceKey(sceneID, i.root, path, "ambient")
	gain := legacyRange(descriptor.Volume, 1)
	spatial := legacySpatial(descriptor)
	return []Voice{{Key: key, Kind: "ambient", Sound: &SoundRef{Asset: asset}, Gain: gain, Spatial: &spatial}}, nil
}

func (i *legacyImporter) oneShotVoice(sceneID, sceneDir, path string) ([]Voice, error) {
	descriptor, source, err := i.descriptor(path)
	if err != nil {
		return nil, err
	}
	if descriptor.ExcludeFromPlaying {
		return nil, nil
	}
	pool, err := i.importPool(source, descriptor)
	if err != nil {
		return nil, err
	}
	voice := Voice{Key: legacyVoiceKey(sceneID, i.root, path, "oneShot"), Kind: "oneShot", Sound: &SoundRef{Pool: pool},
		Gain: legacyRange(descriptor.Volume, 1), Pitch: legacyRange(descriptor.Pitch, 1),
		Trigger: legacyTrigger(descriptor), MaxConcurrent: 1, Overlap: "skip", AvoidImmediateRepeat: true}
	spatial := legacySpatial(descriptor)
	voice.Spatial = &spatial
	return []Voice{voice}, nil
}

func (i *legacyImporter) scriptVoice(sceneID, sceneDir, path string) ([]Voice, error) {
	value, source, err := loadLegacyValue(i.root, path, 0)
	if err != nil {
		return nil, err
	}
	var script legacyScript
	if err := decodeLegacyMap(value, &script); err != nil {
		return nil, err
	}
	voice := Voice{Key: legacyVoiceKey(sceneID, i.root, path, "script"), Kind: "script",
		Gain: legacyRange(script.Volume, 1), Pitch: legacyRange(script.Pitch, 1), Trigger: legacyTrigger(script.legacyDescriptor),
		PositionScope: "sequence", Scenarios: []Scenario{}}
	spatial := legacySpatial(script.legacyDescriptor)
	voice.Spatial = &spatial
	for _, legacy := range script.Scenarios {
		scenario := Scenario{Name: legacy.Name, Weight: legacy.Weight, Steps: []Step{}}
		if scenario.Weight == 0 {
			scenario.Weight = 1
		}
		for _, node := range legacy.Nodes {
			step, err := i.scriptStep(filepath.Dir(source), node)
			if err != nil {
				return nil, err
			}
			scenario.Steps = append(scenario.Steps, step)
		}
		voice.Scenarios = append(voice.Scenarios, scenario)
	}
	return []Voice{voice}, nil
}

func (i *legacyImporter) scriptStep(sceneDir, node string) (Step, error) {
	operation, argument, _ := strings.Cut(strings.TrimSpace(node), " ")
	switch operation {
	case "wait":
		milliseconds, err := strconv.ParseFloat(strings.TrimSpace(argument), 64)
		if err != nil || milliseconds < 0 {
			return Step{}, validationError("invalid legacy wait command %q", node)
		}
		return Step{Type: "delay", Seconds: Fixed(milliseconds / 1000)}, nil
	case "play", "play_no_wait":
		descriptorPath, err := secureLegacyPath(i.root, filepath.Join(sceneDir, filepath.FromSlash(argument)))
		if err != nil {
			return Step{}, err
		}
		descriptor, source, err := i.descriptor(descriptorPath)
		if err != nil {
			return Step{}, err
		}
		pool, err := i.importPool(source, descriptor)
		if err != nil {
			return Step{}, err
		}
		return Step{Type: "play", Sound: &SoundRef{Pool: pool}, WaitUntilEnded: operation == "play"}, nil
	default:
		return Step{}, validationError("unsupported legacy script command %q", node)
	}
}

func (i *legacyImporter) musicVoice(sceneID, sceneDir, path string) ([]Voice, error) {
	value, _, err := loadLegacyValue(i.root, path, 0)
	if err != nil {
		return nil, err
	}
	items, ok := value.([]any)
	if !ok {
		items = []any{value}
	}
	voice := Voice{Key: legacyVoiceKey(sceneID, i.root, path, "music"), Kind: "music", Order: "shuffle",
		AvoidImmediateRepeat: true, Tracks: []Track{}, Gain: Fixed(1)}
	for index, item := range items {
		entry, ok := item.(map[string]any)
		if !ok {
			return nil, validationError("music entry %d is not an object", index+1)
		}
		entryPath := path
		if reference, _ := entry["path"].(string); reference != "" {
			entryPath, err = secureLegacyPath(i.root, filepath.Join(filepath.Dir(path), filepath.FromSlash(reference)))
			if err != nil {
				return nil, err
			}
		}
		resolved, source, err := loadLegacyValue(i.root, entryPath, 0)
		if err != nil {
			return nil, err
		}
		var descriptor legacyDescriptor
		if err := decodeLegacyMap(resolved, &descriptor); err != nil {
			return nil, err
		}
		asset, err := i.importAsset(source, descriptor)
		if err != nil {
			return nil, err
		}
		if index == 0 && !descriptor.Volume.IsZero() {
			voice.Gain = descriptor.Volume
		}
		voice.Tracks = append(voice.Tracks, Track{Asset: asset})
	}
	return []Voice{voice}, nil
}

func (i *legacyImporter) importAsset(descriptorPath string, descriptor legacyDescriptor) (string, error) {
	audioPath, err := sameStemAudio(descriptorPath)
	if err != nil {
		return "", err
	}
	if id := i.assetIDs[audioPath]; id != "" {
		return id, nil
	}
	name := descriptor.Name
	if name == "" {
		name = strings.TrimSuffix(filepath.Base(audioPath), filepath.Ext(audioPath))
	}
	metadata := Asset{Name: name, Author: descriptor.Artist, Tags: []string{"source:legacy"}}
	asset, _, err := i.service.CreateAssetFromFile(i.ctx, audioPath, filepath.Base(audioPath), metadata, i.optimize)
	if err != nil {
		return "", err
	}
	i.assetIDs[audioPath] = asset.ID
	return asset.ID, nil
}

func (i *legacyImporter) importPool(descriptorPath string, descriptor legacyDescriptor) (string, error) {
	if id := i.poolIDs[descriptorPath]; id != "" {
		return id, nil
	}
	directory := strings.TrimSuffix(descriptorPath, filepath.Ext(descriptorPath))
	entries, err := os.ReadDir(directory)
	if err != nil {
		return "", validationError("one-shot %q has no same-stem variant folder", descriptor.Name)
	}
	files := []string{}
	for _, entry := range entries {
		if !entry.IsDir() {
			if _, ok := supportedExtensions[strings.ToLower(filepath.Ext(entry.Name()))]; ok {
				files = append(files, filepath.Join(directory, entry.Name()))
			}
		}
	}
	if len(files) == 0 {
		return "", validationError("one-shot %q has no supported audio variants", descriptor.Name)
	}
	sort.Strings(files)
	name := descriptor.Name
	if name == "" {
		name = filepath.Base(directory)
	}
	pool := Pool{Name: name, Tags: []string{"source:legacy"}, Assets: []WeightedAsset{}}
	for _, audioPath := range files {
		variant := descriptor
		variant.Name = strings.TrimSuffix(filepath.Base(audioPath), filepath.Ext(audioPath))
		asset, err := i.importAsset(audioPath, variant)
		if err != nil {
			return "", err
		}
		pool.Assets = append(pool.Assets, WeightedAsset{Asset: asset, Weight: 1})
	}
	saved, err := i.service.SavePool(i.ctx, pool)
	if err != nil {
		return "", err
	}
	i.poolIDs[descriptorPath] = saved.ID
	return saved.ID, nil
}

func sameStemAudio(descriptorPath string) (string, error) {
	stem := strings.TrimSuffix(descriptorPath, filepath.Ext(descriptorPath))
	matches := []string{}
	for extension := range supportedExtensions {
		candidate := stem + extension
		if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
			matches = append(matches, candidate)
		}
	}
	if len(matches) != 1 {
		return "", validationError("descriptor %q needs exactly one same-stem audio file, found %d", filepath.Base(descriptorPath), len(matches))
	}
	sort.Strings(matches)
	return matches[0], nil
}

func legacyRange(value Range, fallback float64) Range {
	if value.IsZero() {
		return Fixed(fallback)
	}
	return value
}

func legacySpatial(descriptor legacyDescriptor) Spatial {
	if descriptor.IgnorePan {
		return Spatial{Mode: "omni"}
	}
	pan := descriptor.Pan
	if pan.IsZero() {
		return Spatial{Mode: "stereo", Pan: Fixed(0)}
	}
	return Spatial{Mode: "stereo", Pan: Range{Min: pan.Min*2 - 1, Max: pan.Max*2 - 1, set: true}}
}

func legacyTrigger(descriptor legacyDescriptor) *Trigger {
	trigger := &Trigger{InitialDelaySeconds: legacyRange(descriptor.InitialDelay, 0), IntervalSeconds: Fixed(60)}
	if descriptor.Repeat != nil {
		trigger.IntervalSeconds = Range{Min: descriptor.Repeat.MinSeconds, Max: descriptor.Repeat.MaxSeconds, set: true}
	}
	return trigger
}

func legacyVoiceKey(sceneID, root, path, kind string) string {
	relative := filepath.ToSlash(mustRel(root, path))
	hash := sha256.Sum256([]byte(sceneID + "\x00" + relative))
	stem := strings.TrimSuffix(filepath.Base(path), filepath.Ext(path))
	stem = strings.Map(func(r rune) rune {
		if unicode.IsLetter(r) || unicode.IsDigit(r) || r == '-' || r == '_' {
			return r
		}
		return '_'
	}, stem)
	return kind + "." + stem + "." + hex.EncodeToString(hash[:4])
}

func loadLegacyValue(root, filePath string, depth int) (any, string, error) {
	if depth > 16 {
		return nil, "", validationError("legacy JSON path references are nested too deeply")
	}
	filePath, err := secureLegacyPath(root, filePath)
	if err != nil {
		return nil, "", err
	}
	data, err := os.ReadFile(filePath)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return nil, "", validationError("legacy descriptor %q is missing", filepath.Base(filePath))
		}
		return nil, "", err
	}
	if len(data) > int(maxSoundscapeMetadataBytes) {
		return nil, "", validationError("legacy descriptor %q is too large", filepath.Base(filePath))
	}
	var value any
	if err := json.Unmarshal(data, &value); err != nil {
		return nil, "", validationError("invalid legacy descriptor %q: %v", filepath.Base(filePath), err)
	}
	object, ok := value.(map[string]any)
	if !ok {
		return value, filePath, nil
	}
	reference, _ := object["path"].(string)
	if reference == "" {
		return object, filePath, nil
	}
	target, err := secureLegacyPath(root, filepath.Join(filepath.Dir(filePath), filepath.FromSlash(reference)))
	if err != nil {
		return nil, "", err
	}
	baseValue, source, err := loadLegacyValue(root, target, depth+1)
	if err != nil {
		return nil, "", err
	}
	base, ok := baseValue.(map[string]any)
	if !ok {
		return nil, "", validationError("legacy reference %q does not point to an object", reference)
	}
	for key, item := range object {
		if key != "path" {
			base[key] = item
		}
	}
	return base, source, nil
}

func secureLegacyPath(root, name string) (string, error) {
	root, err := filepath.Abs(root)
	if err != nil {
		return "", err
	}
	name, err = filepath.Abs(name)
	if err != nil {
		return "", err
	}
	relative, err := filepath.Rel(root, name)
	if err != nil || relative == ".." || strings.HasPrefix(relative, ".."+string(filepath.Separator)) {
		return "", validationError("legacy reference escapes the pack")
	}
	return name, nil
}

func decodeLegacyMap(value any, target any) error {
	object, ok := value.(map[string]any)
	if !ok {
		return validationError("legacy descriptor must be a JSON object")
	}
	data, err := json.Marshal(object)
	if err != nil {
		return err
	}
	return json.Unmarshal(data, target)
}

func legacyCover(sceneDir string) (string, error) {
	for _, name := range []string{"cover.webp", "icon.webp", "icon.jpg", "icon.jpeg", "icon.png"} {
		candidate := filepath.Join(sceneDir, name)
		if _, err := os.Stat(candidate); err != nil {
			continue
		}
		if strings.HasSuffix(name, ".webp") {
			return candidate, nil
		}
		file, err := os.Open(candidate)
		if err != nil {
			return "", err
		}
		picture, _, decodeErr := image.Decode(file)
		closeErr := file.Close()
		if decodeErr != nil {
			return "", validationError("invalid scene cover: %v", decodeErr)
		}
		if closeErr != nil {
			return "", closeErr
		}
		var output bytes.Buffer
		if err := webp.Encode(&output, picture, webp.Options{Quality: 85}); err != nil {
			return "", err
		}
		target := filepath.Join(sceneDir, ".import-cover.webp")
		if err := os.WriteFile(target, output.Bytes(), 0600); err != nil {
			return "", err
		}
		return target, nil
	}
	return "", nil
}
