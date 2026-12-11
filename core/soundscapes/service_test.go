package soundscapes

import (
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/color"
	"image/gif"
	"image/jpeg"
	"image/png"
	"os"
	"path/filepath"
	"strings"

	"github.com/google/uuid"
	"github.com/navidrome/navidrome/core/ffmpeg"
	"github.com/navidrome/navidrome/model"
	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"
)

type fakeProber struct{}

func (fakeProber) ProbeAudioStream(context.Context, string) (*ffmpeg.AudioProbeResult, error) {
	return &ffmpeg.AudioProbeResult{Codec: "flac", SampleRate: 48000, Channels: 2, DurationMs: 1000}, nil
}

var _ = Describe("Soundscape service", func() {
	var (
		ctx     context.Context
		store   *Store
		service *Service
	)

	BeforeEach(func() {
		ctx = GinkgoT().Context()
		store = NewStore(GinkgoT().TempDir())
		service = NewService(nil, store, fakeProber{})
	})

	putAsset := func(name string, contents []byte) Asset {
		GinkgoHelper()
		blob, err := store.SaveBlob(bytes.NewReader(contents), name+".flac")
		Expect(err).NotTo(HaveOccurred())
		now := store.now().UTC()
		asset := Asset{ID: uuid.NewString(), Name: name, SHA256: blob.SHA256, Bytes: blob.Bytes,
			Codec: "flac", Container: "flac", Extension: ".flac", SampleRate: 48000, Channels: 2,
			DurationMs: 1000, CreatedAt: now, UpdatedAt: now}
		Expect(store.SaveAsset(asset)).To(Succeed())
		return asset
	}

	ambientScene := func(asset Asset, published bool) Scene {
		return Scene{Name: "Forest", Published: published, Voices: []Voice{{
			Key: "ambience.rain", Kind: "ambient", Sound: &SoundRef{Asset: asset.ID}, Gain: Fixed(0.4),
		}}}
	}

	It("round-trips scalar ranges and preserves an explicit zero gain", func() {
		var voice Voice
		Expect(json.Unmarshal([]byte(`{"key":"rain","kind":"ambient","gain":0,"pitch":[0.9,1.1]}`), &voice)).To(Succeed())
		scene := Scene{Voices: []Voice{voice}}
		normalizeScene(&scene, nil)
		voice = scene.Voices[0]
		Expect(voice.Gain.Min).To(Equal(0.0))
		Expect(voice.Gain.IsZero()).To(BeFalse())
		Expect(voice.Pitch.Min).To(Equal(0.9))
		data, err := json.Marshal(voice)
		Expect(err).NotTo(HaveOccurred())
		Expect(string(data)).To(ContainSubstring(`"gain":0`))
		Expect(string(data)).To(ContainSubstring(`"pitch":[0.9,1.1]`))
	})

	It("rejects malformed and descending ranges", func() {
		var value Range
		Expect(json.Unmarshal([]byte(`[1,2,3]`), &value)).NotTo(Succeed())
		Expect(json.Unmarshal([]byte(`[2,1]`), &value)).To(Succeed())
		Expect(validateRange("gain", value, 0, false)).NotTo(Succeed())
	})

	It("transcodes JPEG, PNG, and GIF covers to WebP", func() {
		picture := image.NewRGBA(image.Rect(0, 0, 2, 2))
		picture.Set(0, 0, color.RGBA{R: 255, A: 255})
		encoders := map[string]func(*bytes.Buffer) error{
			"jpeg": func(output *bytes.Buffer) error { return jpeg.Encode(output, picture, nil) },
			"png":  func(output *bytes.Buffer) error { return png.Encode(output, picture) },
			"gif":  func(output *bytes.Buffer) error { return gif.Encode(output, picture, nil) },
		}
		for format, encode := range encoders {
			var input bytes.Buffer
			Expect(encode(&input)).To(Succeed(), format)
			id := uuid.NewString()
			Expect(store.SaveCover(id, &input)).To(Succeed(), format)
			cover, _, err := store.OpenCover(id)
			Expect(err).NotTo(HaveOccurred(), format)
			header := make([]byte, 12)
			_, err = cover.Read(header)
			Expect(err).NotTo(HaveOccurred(), format)
			Expect(cover.Close()).To(Succeed())
			Expect(string(header[:4])).To(Equal("RIFF"), format)
			Expect(string(header[8:])).To(Equal("WEBP"), format)
		}
	})

	It("cleans interrupted uploads when the store is constructed", func() {
		root := GinkgoT().TempDir()
		incoming := filepath.Join(root, "incoming")
		Expect(os.MkdirAll(incoming, 0755)).To(Succeed())
		partial := filepath.Join(incoming, "active.part")
		Expect(os.WriteFile(partial, []byte("partial"), 0600)).To(Succeed())
		NewStore(root)
		_, err := os.Stat(partial)
		Expect(os.IsNotExist(err)).To(BeTrue())
	})

	It("streams uploads, hashes bytes, and deduplicates existing assets", func() {
		first, duplicate, err := service.CreateAsset(ctx, "rain.flac", strings.NewReader("audio-one"), Asset{Name: "Rain"})
		Expect(err).NotTo(HaveOccurred())
		Expect(duplicate).To(BeFalse())
		Expect(first.SHA256).To(MatchRegexp("^[0-9a-f]{64}$"))
		Expect(first.Bytes).To(Equal(int64(len("audio-one"))))
		Expect(first.Codec).To(Equal("flac"))

		second, duplicate, err := service.CreateAsset(ctx, "copy.flac", strings.NewReader("audio-one"), Asset{Name: "Copy"})
		Expect(err).NotTo(HaveOccurred())
		Expect(duplicate).To(BeTrue())
		Expect(second.ID).To(Equal(first.ID))
		assets, err := store.Assets()
		Expect(err).NotTo(HaveOccurred())
		Expect(assets).To(HaveLen(1))
	})

	It("rejects user-controlled storage extensions", func() {
		_, _, err := service.CreateAsset(ctx, "../secret.exe", strings.NewReader("audio"), Asset{Name: "Bad"})
		Expect(err).To(MatchError(ContainSubstring("unsupported audio extension")))
		assets, loadErr := store.Assets()
		Expect(loadErr).NotTo(HaveOccurred())
		Expect(assets).To(BeEmpty())
	})

	It("resolves normalized voices and all pool assets", func() {
		rain := putAsset("rain", []byte("rain"))
		thunderA := putAsset("thunder-a", []byte("thunder-a"))
		thunderB := putAsset("thunder-b", []byte("thunder-b"))
		pool, err := service.SavePool(ctx, Pool{Name: "Thunder", Assets: []WeightedAsset{{Asset: thunderA.ID, Weight: 1}, {Asset: thunderB.ID, Weight: 2}}})
		Expect(err).NotTo(HaveOccurred())
		scene := ambientScene(rain, true)
		scene.Voices = append(scene.Voices, Voice{Key: "weather", Kind: "oneShot", Sound: &SoundRef{Pool: pool.ID}})
		saved, err := service.SaveScene(ctx, scene, "")
		Expect(err).NotTo(HaveOccurred())

		manifest, err := service.Resolve(ctx, saved.ID, true)
		Expect(err).NotTo(HaveOccurred())
		Expect(manifest.Assets).To(HaveLen(3))
		Expect(manifest.Voices[0].Spatial.Mode).To(Equal("omni"))
		Expect(manifest.Voices[1].Trigger.IntervalSeconds).To(Equal(Fixed(60)))
		Expect(manifest.Voices[1].MaxConcurrent).To(Equal(1))
		Expect(manifest.TotalAssetBytes).To(Equal(rain.Bytes + thunderA.Bytes + thunderB.Bytes))
	})

	It("resolves pool defaults dynamically and bumps dependent scene revisions", func() {
		asset := putAsset("thunder", []byte("thunder"))
		gain := Range{Min: 0.2, Max: 0.4, set: true}
		pool, err := service.SavePool(ctx, Pool{Name: "Thunder", Gain: &gain,
			Trigger: &Trigger{IntervalSeconds: Range{Min: 5, Max: 10, set: true}},
			Assets:  []WeightedAsset{{Asset: asset.ID, Weight: 1}}})
		Expect(err).NotTo(HaveOccurred())
		saved, err := service.SaveScene(ctx, Scene{Name: "Storm", Published: true,
			Voices: []Voice{{Key: "storm", Kind: "oneShot", Sound: &SoundRef{Pool: pool.ID}}}}, "")
		Expect(err).NotTo(HaveOccurred())
		stored, err := store.Scene(saved.ID)
		Expect(err).NotTo(HaveOccurred())
		Expect(stored.Voices[0].Gain.IsZero()).To(BeTrue(), "editable scenes must not copy pool defaults")
		manifest, err := service.Resolve(ctx, saved.ID, true)
		Expect(err).NotTo(HaveOccurred())
		Expect(manifest.Voices[0].Gain).To(Equal(gain))
		Expect(manifest.Voices[0].Trigger.IntervalSeconds.Min).To(Equal(5.0))

		updatedGain := Fixed(0.8)
		pool.Gain = &updatedGain
		_, err = service.SavePool(ctx, pool)
		Expect(err).NotTo(HaveOccurred())
		updated, err := store.Scene(saved.ID)
		Expect(err).NotTo(HaveOccurred())
		Expect(updated.Revision).NotTo(Equal(saved.Revision))
		manifest, err = service.Resolve(ctx, saved.ID, true)
		Expect(err).NotTo(HaveOccurred())
		Expect(manifest.Voices[0].Gain).To(Equal(Fixed(0.8)))
	})

	It("enforces optimistic revisions without changing the saved scene", func() {
		asset := putAsset("rain", []byte("rain"))
		saved, err := service.SaveScene(ctx, ambientScene(asset, true), "")
		Expect(err).NotTo(HaveOccurred())
		changed := saved
		changed.Name = "Changed"
		_, err = service.SaveScene(ctx, changed, "stale-revision")
		Expect(err).To(MatchError(ErrConflict))
		current, err := store.Scene(saved.ID)
		Expect(err).NotTo(HaveOccurred())
		Expect(current.Name).To(Equal("Forest"))
		Expect(current.Revision).To(Equal(saved.Revision))
	})

	It("protects referenced assets and pools from deletion", func() {
		asset := putAsset("thunder", []byte("thunder"))
		pool, err := service.SavePool(ctx, Pool{Name: "Thunder", Assets: []WeightedAsset{{Asset: asset.ID, Weight: 1}}})
		Expect(err).NotTo(HaveOccurred())
		scene := Scene{Name: "Storm", Published: true, Voices: []Voice{{Key: "storm", Kind: "oneShot", Sound: &SoundRef{Pool: pool.ID}}}}
		_, err = service.SaveScene(ctx, scene, "")
		Expect(err).NotTo(HaveOccurred())
		Expect(store.DeletePool(pool.ID)).To(MatchError(ErrInUse))
		Expect(store.DeleteAsset(asset.ID)).To(MatchError(ErrInUse))
		usage, err := store.AssetUsage(asset.ID)
		Expect(err).NotTo(HaveOccurred())
		Expect(usage.Pools).To(HaveLen(1))
		Expect(usage.Scenes).To(HaveLen(1))
	})

	It("requires confirmation before replacing used bytes and bumps scene revisions", func() {
		asset := putAsset("rain", []byte("old"))
		scene, err := service.SaveScene(ctx, ambientScene(asset, true), "")
		Expect(err).NotTo(HaveOccurred())
		_, err = service.ReplaceAsset(ctx, asset.ID, "rain.flac", strings.NewReader("new"), false)
		Expect(err).To(MatchError(ErrInUse))
		replaced, err := service.ReplaceAsset(ctx, asset.ID, "rain.flac", strings.NewReader("new"), true)
		Expect(err).NotTo(HaveOccurred())
		Expect(replaced.SHA256).NotTo(Equal(asset.SHA256))
		updated, err := store.Scene(scene.ID)
		Expect(err).NotTo(HaveOccurred())
		Expect(updated.Revision).NotTo(Equal(scene.Revision))
	})

	It("lists only published scenes to player callers", func() {
		asset := putAsset("rain", []byte("rain"))
		published, err := service.SaveScene(ctx, ambientScene(asset, true), "")
		Expect(err).NotTo(HaveOccurred())
		draft := ambientScene(asset, false)
		draft.Name = "Draft"
		_, err = service.SaveScene(ctx, draft, "")
		Expect(err).NotTo(HaveOccurred())
		page, err := service.ListScenes(ctx, Query{}, false)
		Expect(err).NotTo(HaveOccurred())
		Expect(page.Total).To(Equal(1))
		Expect(page.Items[0].ID).To(Equal(published.ID))
		_, err = service.Resolve(ctx, published.ID, false)
		Expect(err).NotTo(HaveOccurred())
	})

	It("validates references before publishing", func() {
		scene := Scene{Name: "Broken", Published: true, Voices: []Voice{{
			Key: "rain", Kind: "ambient", Sound: &SoundRef{Asset: uuid.NewString()},
		}}}
		_, err := service.SaveScene(ctx, scene, "")
		Expect(err).To(MatchError(model.ErrValidation))
		scenes, loadErr := store.Scenes()
		Expect(loadErr).NotTo(HaveOccurred())
		Expect(scenes).To(BeEmpty())
	})
})
