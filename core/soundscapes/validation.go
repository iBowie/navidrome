package soundscapes

import (
	"fmt"
	"math"
	"strings"

	"github.com/google/uuid"
	"github.com/navidrome/navidrome/model"
)

const (
	maxSceneVoices   = 256
	maxScenarios     = 256
	maxScriptSteps   = 256
	maxMusicTracks   = 1024
	maxSceneAssets   = 1024
	maxMetadataRunes = 200
)

var supportedCodecs = map[string]bool{
	"flac": true, "mp3": true, "vorbis": true, "opus": true,
	"pcm_s16le": true, "pcm_s24le": true, "pcm_s32le": true, "pcm_u8": true,
}

var supportedExtensions = map[string]string{
	".flac": "flac", ".mp3": "mp3", ".ogg": "ogg", ".oga": "ogg",
	".opus": "opus", ".wav": "wav", ".wave": "wav",
}

func validationError(format string, args ...any) error {
	return fmt.Errorf("%w: %s", model.ErrValidation, fmt.Sprintf(format, args...))
}

func validUUID(id string) bool { return uuid.Validate(id) == nil }

func validateMetadata(name string, tags []string) error {
	if strings.TrimSpace(name) == "" {
		return validationError("name is required")
	}
	if len([]rune(name)) > maxMetadataRunes {
		return validationError("name exceeds %d characters", maxMetadataRunes)
	}
	if len(tags) > 64 {
		return validationError("at most 64 tags are allowed")
	}
	for _, tag := range tags {
		if strings.TrimSpace(tag) == "" || len([]rune(tag)) > maxMetadataRunes {
			return validationError("tags must be non-empty and at most %d characters", maxMetadataRunes)
		}
	}
	return nil
}

func validateRange(name string, value Range, minimum float64, strictlyPositive bool) error {
	if err := value.validate(name, minimum, true); err != nil {
		return validationError("%s", err)
	}
	if strictlyPositive && value.Max <= 0 {
		return validationError("%s must be positive", name)
	}
	return nil
}

func validatePan(name string, value Range) error {
	if err := validateRange(name, value, -1, false); err != nil {
		return err
	}
	if value.Max > 1 {
		return validationError("%s exceeds +1", name)
	}
	return nil
}

func validateSpatial(spatial *Spatial) error {
	if spatial == nil {
		return nil
	}
	if spatial.Mode != "omni" && spatial.Mode != "stereo" {
		return validationError("spatial mode must be omni or stereo")
	}
	if spatial.Mode == "omni" && !spatial.Pan.IsZero() {
		return validationError("omni spatial mode cannot include pan")
	}
	if spatial.Mode == "stereo" {
		return validatePan("pan", spatial.Pan)
	}
	return nil
}

func validateTrigger(trigger *Trigger) error {
	if trigger == nil {
		return nil
	}
	if err := validateRange("initial delay", trigger.InitialDelaySeconds, 0, false); err != nil {
		return err
	}
	if err := validateRange("interval", trigger.IntervalSeconds, 0, true); err != nil {
		return err
	}
	return nil
}

func validateSound(sound *SoundRef, assets map[string]Asset, pools map[string]Pool) error {
	if sound == nil || (sound.Asset == "") == (sound.Pool == "") {
		return validationError("sound must reference exactly one asset or pool")
	}
	if sound.Asset != "" {
		if _, ok := assets[sound.Asset]; !ok {
			return validationError("asset %q does not exist", sound.Asset)
		}
	} else if _, ok := pools[sound.Pool]; !ok {
		return validationError("pool %q does not exist", sound.Pool)
	}
	return nil
}

func normalizeScene(scene *Scene, pools map[string]Pool) {
	scene.FormatVersion = 1
	if scene.Voices == nil {
		scene.Voices = []Voice{}
	}
	for i := range scene.Voices {
		voice := &scene.Voices[i]
		var pool Pool
		if voice.Sound != nil && voice.Sound.Pool != "" {
			pool = pools[voice.Sound.Pool]
		}
		if voice.Gain.IsZero() {
			if pool.Gain != nil {
				voice.Gain = *pool.Gain
			} else {
				voice.Gain = Fixed(1)
			}
		}
		switch voice.Kind {
		case "ambient":
			if voice.Spatial == nil {
				voice.Spatial = &Spatial{Mode: "omni"}
			}
		case "oneShot", "script":
			if voice.Trigger == nil {
				voice.Trigger = &Trigger{}
				if pool.Trigger != nil {
					voice.Trigger = pool.Trigger
				}
			}
			if voice.Trigger.IntervalSeconds.IsZero() {
				voice.Trigger.IntervalSeconds = Fixed(60)
			}
			if voice.Pitch.IsZero() {
				if pool.Pitch != nil {
					voice.Pitch = *pool.Pitch
				} else {
					voice.Pitch = Fixed(1)
				}
			}
			if voice.Spatial == nil {
				if pool.Spatial != nil {
					spatial := *pool.Spatial
					voice.Spatial = &spatial
				} else {
					voice.Spatial = &Spatial{Mode: "stereo", Pan: Fixed(0)}
				}
			}
		}
		if voice.Kind == "oneShot" {
			if voice.MaxConcurrent == 0 {
				voice.MaxConcurrent = 1
			}
			if voice.Overlap == "" {
				voice.Overlap = "skip"
			}
		}
		if voice.Kind == "script" {
			if voice.PositionScope == "" {
				voice.PositionScope = "sequence"
			}
			normalizeScriptSteps(voice, pools)
		}
		if voice.Kind == "music" {
			if voice.Order == "" {
				voice.Order = "sequential"
			}
			if voice.Tracks == nil {
				voice.Tracks = []Track{}
			}
		}
	}
}

func normalizeScriptSteps(voice *Voice, pools map[string]Pool) {
	for scenarioIndex := range voice.Scenarios {
		for stepIndex := range voice.Scenarios[scenarioIndex].Steps {
			step := &voice.Scenarios[scenarioIndex].Steps[stepIndex]
			if step.Type != "play" {
				continue
			}
			var pool Pool
			if step.Sound != nil && step.Sound.Pool != "" {
				pool = pools[step.Sound.Pool]
			}
			if step.Gain == nil {
				value := voice.Gain
				if pool.Gain != nil {
					value = *pool.Gain
				}
				step.Gain = &value
			}
			if step.Pitch == nil {
				value := voice.Pitch
				if pool.Pitch != nil {
					value = *pool.Pitch
				}
				step.Pitch = &value
			}
			if step.Pan == nil {
				value := voice.Spatial.Pan
				if pool.Spatial != nil {
					value = pool.Spatial.Pan
				}
				step.Pan = &value
			}
		}
	}
}

func validateScene(scene *Scene, assets map[string]Asset, pools map[string]Pool) error {
	if scene.FormatVersion != 1 {
		return validationError("formatVersion must be 1")
	}
	if err := validateMetadata(scene.Name, scene.Tags); err != nil {
		return err
	}
	if len(scene.Voices) > maxSceneVoices {
		return validationError("a scene supports at most %d voices", maxSceneVoices)
	}
	keys := map[string]bool{}
	for _, feature := range scene.RequiredFeatures {
		if strings.TrimSpace(feature) == "" || len(feature) > 100 {
			return validationError("required feature names must be non-empty and at most 100 characters")
		}
	}
	for _, voice := range scene.Voices {
		if err := validateVoice(voice, assets, pools); err != nil {
			return fmt.Errorf("voice %q: %w", voice.Key, err)
		}
		if strings.TrimSpace(voice.Key) == "" || len(voice.Key) > 200 {
			return validationError("voice key is required and must be at most 200 characters")
		}
		if keys[voice.Key] {
			return validationError("voice key %q is duplicated", voice.Key)
		}
		keys[voice.Key] = true
	}
	return nil
}

func validateVoice(voice Voice, assets map[string]Asset, pools map[string]Pool) error {
	if err := validateRange("gain", voice.Gain, 0, false); err != nil {
		return err
	}
	if err := validateSpatial(voice.Spatial); err != nil {
		return err
	}
	switch voice.Kind {
	case "ambient":
		return validateSound(voice.Sound, assets, pools)
	case "oneShot":
		return validateOneShot(voice, assets, pools)
	case "script":
		return validateScript(voice, assets, pools)
	case "music":
		return validateMusic(voice, assets)
	default:
		return validationError("kind must be ambient, oneShot, script, or music")
	}
}

func validateOneShot(voice Voice, assets map[string]Asset, pools map[string]Pool) error {
	if err := validateSound(voice.Sound, assets, pools); err != nil {
		return err
	}
	if err := validateTrigger(voice.Trigger); err != nil {
		return err
	}
	if err := validateRange("pitch", voice.Pitch, 0, true); err != nil {
		return err
	}
	if voice.MaxConcurrent < 1 || voice.MaxConcurrent > 64 {
		return validationError("maxConcurrent must be between 1 and 64")
	}
	if voice.Overlap != "skip" && voice.Overlap != "replace" {
		return validationError("overlap must be skip or replace")
	}
	return nil
}

func validateScript(voice Voice, assets map[string]Asset, pools map[string]Pool) error {
	if err := validateTrigger(voice.Trigger); err != nil {
		return err
	}
	if err := validateRange("pitch", voice.Pitch, 0, true); err != nil {
		return err
	}
	if voice.PositionScope != "sequence" && voice.PositionScope != "step" {
		return validationError("positionScope must be sequence or step")
	}
	if len(voice.Scenarios) == 0 || len(voice.Scenarios) > maxScenarios {
		return validationError("a script requires 1 to %d scenarios", maxScenarios)
	}
	for _, scenario := range voice.Scenarios {
		if scenario.Weight <= 0 || math.IsNaN(scenario.Weight) || math.IsInf(scenario.Weight, 0) || len(scenario.Steps) == 0 || len(scenario.Steps) > maxScriptSteps {
			return validationError("scenario %q needs positive weight and 1 to %d steps", scenario.Name, maxScriptSteps)
		}
		for _, step := range scenario.Steps {
			if err := validateScriptStep(step, assets, pools); err != nil {
				return err
			}
		}
	}
	return nil
}

func validateScriptStep(step Step, assets map[string]Asset, pools map[string]Pool) error {
	switch step.Type {
	case "play":
		if err := validateSound(step.Sound, assets, pools); err != nil {
			return err
		}
		if !step.Seconds.IsZero() {
			return validationError("play steps cannot have delay seconds")
		}
	case "delay":
		if step.Sound != nil {
			return validationError("delay steps cannot have sound")
		}
		if err := validateRange("delay", step.Seconds, 0, false); err != nil {
			return err
		}
	default:
		return validationError("script step type must be play or delay")
	}
	if step.Gain != nil {
		if err := validateRange("step gain", *step.Gain, 0, false); err != nil {
			return err
		}
	}
	if step.Pitch != nil {
		if err := validateRange("step pitch", *step.Pitch, 0, true); err != nil {
			return err
		}
	}
	if step.Pan != nil {
		return validatePan("step pan", *step.Pan)
	}
	return nil
}

func validateMusic(voice Voice, assets map[string]Asset) error {
	if voice.Order != "sequential" && voice.Order != "shuffle" {
		return validationError("music order must be sequential or shuffle")
	}
	if len(voice.Tracks) == 0 || len(voice.Tracks) > maxMusicTracks {
		return validationError("a music voice requires 1 to %d tracks", maxMusicTracks)
	}
	if err := validateRange("music gap", voice.GapSeconds, 0, false); err != nil {
		return err
	}
	if err := validateRange("music fade", voice.FadeSeconds, 0, false); err != nil {
		return err
	}
	for _, track := range voice.Tracks {
		if (track.Asset == "") == (track.Song == "") {
			return validationError("music track must reference exactly one asset or song")
		}
		if track.Asset != "" {
			if _, ok := assets[track.Asset]; !ok {
				return validationError("asset %q does not exist", track.Asset)
			}
		} else if strings.TrimSpace(track.Song) == "" {
			return validationError("song id is required")
		}
	}
	return nil
}

func validateAsset(asset Asset) error {
	if !validUUID(asset.ID) {
		return validationError("invalid asset id")
	}
	if err := validateMetadata(asset.Name, asset.Tags); err != nil {
		return err
	}
	if !validHash(asset.SHA256) || asset.Bytes <= 0 {
		return validationError("asset hash and positive byte count are required")
	}
	if !supportedCodecs[asset.Codec] {
		return validationError("unsupported audio codec %q", asset.Codec)
	}
	if _, ok := supportedExtensions[asset.Extension]; !ok {
		return validationError("unsupported audio extension %q", asset.Extension)
	}
	if asset.Channels < 0 || asset.SampleRate < 0 || asset.DurationMs < 0 {
		return validationError("audio technical metadata cannot be negative")
	}
	if asset.Loop != nil && (asset.Loop.StartMs < 0 || asset.Loop.EndMs <= asset.Loop.StartMs || asset.Loop.EndMs > asset.DurationMs) {
		return validationError("loop points are outside the asset duration")
	}
	return nil
}

func validatePool(pool Pool, assets map[string]Asset) error {
	if !validUUID(pool.ID) {
		return validationError("invalid pool id")
	}
	if err := validateMetadata(pool.Name, pool.Tags); err != nil {
		return err
	}
	if len(pool.Assets) == 0 || len(pool.Assets) > maxSceneAssets {
		return validationError("a pool requires 1 to %d assets", maxSceneAssets)
	}
	for _, ref := range pool.Assets {
		if _, ok := assets[ref.Asset]; !ok {
			return validationError("asset %q does not exist", ref.Asset)
		}
		if ref.Weight <= 0 || math.IsNaN(ref.Weight) || math.IsInf(ref.Weight, 0) {
			return validationError("pool asset weights must be positive")
		}
	}
	if pool.Gain != nil {
		if err := validateRange("gain", *pool.Gain, 0, false); err != nil {
			return err
		}
	}
	if pool.Pitch != nil {
		if err := validateRange("pitch", *pool.Pitch, 0, true); err != nil {
			return err
		}
	}
	if err := validateSpatial(pool.Spatial); err != nil {
		return err
	}
	return validateTrigger(pool.Trigger)
}

func validHash(hash string) bool {
	if len(hash) != 64 {
		return false
	}
	for _, char := range hash {
		if (char < '0' || char > '9') && (char < 'a' || char > 'f') {
			return false
		}
	}
	return true
}
