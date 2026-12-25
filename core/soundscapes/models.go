package soundscapes

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"time"
)

type Range struct {
	Min float64
	Max float64
	set bool
}

func Fixed(value float64) Range { return Range{Min: value, Max: value, set: true} }

func (r Range) IsZero() bool { return !r.set && r.Min == 0 && r.Max == 0 }

func (r Range) MarshalJSON() ([]byte, error) {
	if math.IsNaN(r.Min) || math.IsNaN(r.Max) || math.IsInf(r.Min, 0) || math.IsInf(r.Max, 0) {
		return nil, errors.New("range values must be finite")
	}
	if r.Min == r.Max {
		return json.Marshal(r.Min)
	}
	return json.Marshal([2]float64{r.Min, r.Max})
}

func (r *Range) UnmarshalJSON(data []byte) error {
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.UseNumber()
	var value any
	if err := decoder.Decode(&value); err != nil {
		return err
	}
	parse := func(v any) (float64, error) {
		n, ok := v.(json.Number)
		if !ok {
			return 0, errors.New("range values must be numbers")
		}
		f, err := n.Float64()
		if err != nil || math.IsNaN(f) || math.IsInf(f, 0) {
			return 0, errors.New("range values must be finite numbers")
		}
		return f, nil
	}
	switch v := value.(type) {
	case json.Number:
		f, err := parse(v)
		if err != nil {
			return err
		}
		*r = Fixed(f)
		r.set = true
		return nil
	case []any:
		if len(v) != 2 {
			return errors.New("range must have exactly two values")
		}
		min, err := parse(v[0])
		if err != nil {
			return err
		}
		max, err := parse(v[1])
		if err != nil {
			return err
		}
		*r = Range{Min: min, Max: max, set: true}
		return nil
	default:
		return errors.New("range must be a number or two-element array")
	}
}

type LoopMetadata struct {
	StartMs int64 `json:"startMs"`
	EndMs   int64 `json:"endMs"`
}

type Asset struct {
	ID                 string        `json:"id"`
	Name               string        `json:"name"`
	Description        string        `json:"description,omitempty"`
	Author             string        `json:"author,omitempty"`
	Source             string        `json:"source,omitempty"`
	License            string        `json:"license,omitempty"`
	Attribution        string        `json:"attribution,omitempty"`
	Tags               []string      `json:"tags,omitempty"`
	SHA256             string        `json:"sha256"`
	Bytes              int64         `json:"bytes"`
	Codec              string        `json:"codec"`
	Container          string        `json:"container"`
	Extension          string        `json:"extension,omitempty"`
	SampleRate         int           `json:"sampleRate"`
	Channels           int           `json:"channels"`
	DurationMs         int64         `json:"durationMs"`
	IntegratedLoudness *float64      `json:"integratedLoudness,omitempty"`
	Loop               *LoopMetadata `json:"loop,omitempty"`
	CreatedAt          time.Time     `json:"createdAt"`
	UpdatedAt          time.Time     `json:"updatedAt"`
}

type WeightedAsset struct {
	Asset  string  `json:"asset"`
	Weight float64 `json:"weight"`
}

type Pool struct {
	ID          string          `json:"id"`
	Name        string          `json:"name"`
	Description string          `json:"description,omitempty"`
	Tags        []string        `json:"tags,omitempty"`
	Assets      []WeightedAsset `json:"assets"`
	Gain        *Range          `json:"gain,omitempty"`
	Pitch       *Range          `json:"pitch,omitempty"`
	Trigger     *Trigger        `json:"trigger,omitempty"`
	Spatial     *Spatial        `json:"spatial,omitempty"`
	CreatedAt   time.Time       `json:"createdAt"`
	UpdatedAt   time.Time       `json:"updatedAt"`
}

type Collection struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type Scene struct {
	FormatVersion    int         `json:"formatVersion"`
	ID               string      `json:"id"`
	Revision         string      `json:"revision"`
	Name             string      `json:"name"`
	Author           string      `json:"author,omitempty"`
	Description      string      `json:"description,omitempty"`
	Collection       *Collection `json:"collection,omitempty"`
	Tags             []string    `json:"tags,omitempty"`
	Cover            string      `json:"cover,omitempty"`
	RequiredFeatures []string    `json:"requiredFeatures,omitempty"`
	Published        bool        `json:"published"`
	Voices           []Voice     `json:"voices"`
	CreatedAt        time.Time   `json:"createdAt"`
	UpdatedAt        time.Time   `json:"updatedAt"`
}

type Voice struct {
	Key                  string     `json:"key"`
	Name                 string     `json:"name,omitempty"`
	Kind                 string     `json:"kind"`
	Sound                *SoundRef  `json:"sound,omitempty"`
	Trigger              *Trigger   `json:"trigger,omitempty"`
	Gain                 Range      `json:"gain,omitzero"`
	Pitch                Range      `json:"pitch,omitzero"`
	Spatial              *Spatial   `json:"spatial,omitempty"`
	MaxConcurrent        int        `json:"maxConcurrent,omitempty"`
	Overlap              string     `json:"overlap,omitempty"`
	AvoidImmediateRepeat bool       `json:"avoidImmediateRepeat,omitempty"`
	PositionScope        string     `json:"positionScope,omitempty"`
	Scenarios            []Scenario `json:"scenarios,omitempty"`
	Tracks               []Track    `json:"tracks,omitempty"`
	Order                string     `json:"order,omitempty"`
	GapSeconds           Range      `json:"gapSeconds,omitzero"`
	FadeSeconds          Range      `json:"fadeSeconds,omitzero"`
}

type SoundRef struct {
	Asset string `json:"asset,omitempty"`
	Pool  string `json:"pool,omitempty"`
}

type Trigger struct {
	InitialDelaySeconds Range `json:"initialDelaySeconds,omitzero"`
	IntervalSeconds     Range `json:"intervalSeconds,omitzero"`
}

type Spatial struct {
	Mode string `json:"mode"`
	Pan  Range  `json:"pan,omitzero"`
}

type Scenario struct {
	Name   string  `json:"name"`
	Weight float64 `json:"weight"`
	Steps  []Step  `json:"steps"`
}

type Step struct {
	Type           string    `json:"type"`
	Sound          *SoundRef `json:"sound,omitempty"`
	WaitUntilEnded bool      `json:"waitUntilEnded,omitempty"`
	Seconds        Range     `json:"seconds,omitzero"`
	Gain           *Range    `json:"gain,omitempty"`
	Pitch          *Range    `json:"pitch,omitempty"`
	Pan            *Range    `json:"pan,omitempty"`
}

type Track struct {
	Asset string `json:"asset,omitempty"`
	Song  string `json:"song,omitempty"`
}

type Summary struct {
	ID                   string      `json:"id"`
	Revision             string      `json:"revision"`
	Name                 string      `json:"name"`
	Author               string      `json:"author,omitempty"`
	Description          string      `json:"description,omitempty"`
	Collection           *Collection `json:"collection,omitempty"`
	Tags                 []string    `json:"tags,omitempty"`
	Cover                string      `json:"cover,omitempty"`
	VoiceCount           int         `json:"voiceCount"`
	TotalAssetBytes      int64       `json:"totalAssetBytes"`
	ReferencedSongCount  int         `json:"referencedSongCount"`
	Available            bool        `json:"available"`
	UnavailableSongCount int         `json:"unavailableSongCount"`
	Published            bool        `json:"published,omitempty"`
}

type ResolvedAsset struct {
	ID         string        `json:"id"`
	SHA256     string        `json:"sha256"`
	Bytes      int64         `json:"bytes"`
	Codec      string        `json:"codec"`
	Container  string        `json:"container"`
	SampleRate int           `json:"sampleRate"`
	Channels   int           `json:"channels"`
	DurationMs int64         `json:"durationMs"`
	Loop       *LoopMetadata `json:"loop,omitempty"`
}

type ReplayGain struct {
	TrackGain *float64 `json:"trackGain,omitempty"`
	AlbumGain *float64 `json:"albumGain,omitempty"`
	TrackPeak *float64 `json:"trackPeak,omitempty"`
	AlbumPeak *float64 `json:"albumPeak,omitempty"`
}

type Song struct {
	ReplayGain  ReplayGain `json:"replayGain"`
	ID          string     `json:"id"`
	Title       string     `json:"title"`
	Artist      string     `json:"artist"`
	Album       string     `json:"album"`
	AlbumID     string     `json:"albumId,omitempty"`
	CoverArt    string     `json:"coverArt,omitempty"`
	Duration    float32    `json:"duration"`
	Size        int64      `json:"size"`
	Suffix      string     `json:"suffix"`
	ContentType string     `json:"contentType,omitempty"`
	FileVersion string     `json:"fileVersion"`
}

type UnavailableSong struct {
	ID     string `json:"id"`
	Reason string `json:"reason"`
}

type Manifest struct {
	Scene
	Assets              map[string]ResolvedAsset `json:"assets"`
	Pools               map[string]Pool          `json:"pools"`
	Songs               map[string]Song          `json:"songs"`
	UnavailableSongs    []UnavailableSong        `json:"unavailableSongs"`
	TotalAssetBytes     int64                    `json:"totalAssetBytes"`
	ReferencedSongCount int                      `json:"referencedSongCount"`
}

type Usage struct {
	Pools  []Summary `json:"pools,omitempty"`
	Scenes []Summary `json:"scenes,omitempty"`
}

func (u Usage) Empty() bool { return len(u.Pools) == 0 && len(u.Scenes) == 0 }

func (r Range) validate(name string, min float64, allowZero bool) error {
	if math.IsNaN(r.Min) || math.IsNaN(r.Max) || math.IsInf(r.Min, 0) || math.IsInf(r.Max, 0) {
		return fmt.Errorf("%s values must be finite", name)
	}
	if r.Min > r.Max {
		return fmt.Errorf("%s minimum exceeds maximum", name)
	}
	if r.Min < min || (!allowZero && r.Min == 0 && min == 0) {
		return fmt.Errorf("%s is below its minimum", name)
	}
	return nil
}
