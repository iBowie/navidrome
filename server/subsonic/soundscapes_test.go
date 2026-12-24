package subsonic

import (
	"bytes"
	"context"
	"encoding/json"
	"image"
	"net/http"
	"net/http/httptest"
	"strings"
	"time"

	"github.com/gen2brain/webp"
	"github.com/google/uuid"
	"github.com/navidrome/navidrome/conf"
	"github.com/navidrome/navidrome/core/soundscapes"
	"github.com/navidrome/navidrome/db"
	"github.com/navidrome/navidrome/model"
	"github.com/navidrome/navidrome/model/request"
	"github.com/navidrome/navidrome/persistence"
	"github.com/navidrome/navidrome/persistence/persistencetest"
	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"
)

var _ = Describe("Soundscape endpoints", func() {
	var (
		ctx         context.Context
		adminCtx    context.Context
		userCtx     context.Context
		ds          model.DataStore
		router      *Router
		asset       soundscapes.Asset
		scene       soundscapes.Scene
		admin       model.User
		regularUser model.User
	)

	BeforeEach(func() {
		ctx = GinkgoT().Context()
		conf.Update(func(c *conf.Options) { c.SoundscapeFolder = conf.NewDir(GinkgoT().TempDir()) })
		ds = persistence.New(db.Db())
		admin = model.User{ID: "admin", UserName: "admin", IsAdmin: true}
		regularUser = model.User{ID: "regular", UserName: "regular"}
		putUsers(ctx, ds, admin, regularUser)
		Expect(ds.Library().Put(ctx, &model.Library{ID: 2, Name: "Private", Path: "/private"})).To(Succeed())
		Expect(ds.User().SetUserLibraries(ctx, regularUser.ID, []int{model.DefaultLibraryID})).To(Succeed())
		persistencetest.PutMediaFiles(ctx, ds,
			model.MediaFile{ID: "visible", Title: "Visible", Artist: "Artist", Album: "Album", AlbumID: "album", Path: "visible.flac", Size: 100, UpdatedAt: time.Unix(100, 0)},
			model.MediaFile{ID: "hidden", Title: "Hidden", Path: "/private/hidden-location.flac", LibraryID: 2, Size: 200, UpdatedAt: time.Unix(200, 0)},
		)
		adminCtx = request.WithUser(ctx, admin)
		userCtx = request.WithUser(ctx, regularUser)
		router = New(ds, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil)

		blob, err := router.soundscapes.Store.SaveBlob(strings.NewReader("soundscape-audio"), "rain.flac")
		Expect(err).NotTo(HaveOccurred())
		now := time.Now().UTC()
		asset = soundscapes.Asset{ID: uuid.NewString(), Name: "Rain", SHA256: blob.SHA256, Bytes: blob.Bytes,
			Codec: "flac", Container: "flac", Extension: ".flac", SampleRate: 48000, Channels: 2,
			DurationMs: 1000, CreatedAt: now, UpdatedAt: now}
		Expect(router.soundscapes.Store.SaveAsset(asset)).To(Succeed())
		scene, err = router.soundscapes.SaveScene(adminCtx, soundscapes.Scene{
			Name: "Storm", Published: true,
			Voices: []soundscapes.Voice{
				{Key: "rain", Kind: "ambient", Sound: &soundscapes.SoundRef{Asset: asset.ID}},
				{Key: "music", Kind: "music", Tracks: []soundscapes.Track{{Song: "visible"}, {Song: "hidden"}}},
			},
		}, "")
		Expect(err).NotTo(HaveOccurred())
	})

	It("omits inaccessible songs and never serializes their paths", func() {
		manifest, err := router.soundscapes.Resolve(userCtx, scene.ID, true)
		Expect(err).NotTo(HaveOccurred())
		Expect(manifest.Songs).To(HaveKey("visible"))
		Expect(manifest.Songs).NotTo(HaveKey("hidden"))
		Expect(manifest.UnavailableSongs).To(ConsistOf(soundscapes.UnavailableSong{ID: "hidden", Reason: "not found or not accessible"}))
		Expect(manifest.Voices[1].Tracks).To(ConsistOf(soundscapes.Track{Song: "visible"}))
		body, err := json.Marshal(manifest)
		Expect(err).NotTo(HaveOccurred())
		Expect(string(body)).NotTo(ContainSubstring("hidden-location"))
		Expect(string(body)).NotTo(ContainSubstring("/private"))
	})

	It("changes the manifest revision when a referenced song file version changes", func() {
		before, err := router.soundscapes.Resolve(userCtx, scene.ID, true)
		Expect(err).NotTo(HaveOccurred())
		song, err := ds.MediaFile().Get(adminCtx, "visible")
		Expect(err).NotTo(HaveOccurred())
		song.Size = 101
		song.UpdatedAt = time.Unix(300, 0)
		Expect(ds.MediaFile().Put(adminCtx, song)).To(Succeed())
		after, err := router.soundscapes.Resolve(userCtx, scene.ID, true)
		Expect(err).NotTo(HaveOccurred())
		Expect(after.Revision).NotTo(Equal(before.Revision))
	})

	It("validates all song references when an administrator saves", func() {
		_, err := router.soundscapes.SaveScene(userCtx, soundscapes.Scene{
			Name: "Hidden music", Published: true,
			Voices: []soundscapes.Voice{{Key: "music", Kind: "music", Tracks: []soundscapes.Track{{Song: "hidden"}}}},
		}, "")
		Expect(err).To(MatchError(model.ErrValidation))
	})

	It("returns the manifest with a revision ETag and supports 304", func() {
		manifest, err := router.soundscapes.Resolve(userCtx, scene.ID, true)
		Expect(err).NotTo(HaveOccurred())
		w := httptest.NewRecorder()
		r := newGetRequest("id=" + scene.ID).WithContext(userCtx)
		_, err = router.GetSoundscape(w, r)
		Expect(err).NotTo(HaveOccurred())
		Expect(w.Code).To(Equal(http.StatusOK))
		etag := w.Header().Get("ETag")
		Expect(etag).To(Equal(`"` + manifest.Revision + `"`))
		Expect(w.Body.String()).To(ContainSubstring(`"soundscape"`))

		notModified := httptest.NewRecorder()
		r = newGetRequest("id=" + scene.ID).WithContext(userCtx)
		r.Header.Set("If-None-Match", etag)
		_, err = router.GetSoundscape(notModified, r)
		Expect(err).NotTo(HaveOccurred())
		Expect(notModified.Code).To(Equal(http.StatusNotModified))
		Expect(notModified.Body.Len()).To(BeZero())
	})

	It("serves published blobs with immutable caching and byte ranges", func() {
		w := httptest.NewRecorder()
		r := newGetRequest("hash=" + asset.SHA256).WithContext(userCtx)
		r.Header.Set("Range", "bytes=2-6")
		_, err := router.GetSoundscapeAsset(w, r)
		Expect(err).NotTo(HaveOccurred())
		Expect(w.Code).To(Equal(http.StatusPartialContent))
		Expect(w.Header().Get("Accept-Ranges")).To(Equal("bytes"))
		Expect(w.Header().Get("Cache-Control")).To(Equal("private, max-age=31536000, immutable"))
		Expect(w.Header().Get("ETag")).To(Equal(`"` + asset.SHA256 + `"`))
		Expect(w.Header().Get("Content-Range")).To(Equal("bytes 2-6/16"))
		Expect(w.Body.String()).To(Equal("undsc"))
	})

	It("does not expose assets used only by drafts", func() {
		draft, err := router.soundscapes.SaveScene(adminCtx, soundscapes.Scene{
			Name: "Draft", Voices: []soundscapes.Voice{{Key: "rain", Kind: "ambient", Sound: &soundscapes.SoundRef{Asset: asset.ID}}},
		}, "")
		Expect(err).NotTo(HaveOccurred())
		_, err = router.soundscapes.Store.Scene(scene.ID)
		Expect(err).NotTo(HaveOccurred())
		Expect(router.soundscapes.Store.DeleteScene(scene.ID)).To(Succeed())
		_, err = router.soundscapes.PublishedAsset(asset.SHA256)
		Expect(err).To(MatchError(model.ErrNotFound))
		Expect(router.soundscapes.Store.DeleteScene(draft.ID)).To(Succeed())
	})

	It("returns only published scenes from getSoundscapes", func() {
		_, err := router.soundscapes.SaveScene(adminCtx, soundscapes.Scene{
			Name: "Draft", Voices: []soundscapes.Voice{{Key: "rain", Kind: "ambient", Sound: &soundscapes.SoundRef{Asset: asset.ID}}},
		}, "")
		Expect(err).NotTo(HaveOccurred())
		w := httptest.NewRecorder()
		_, err = router.GetSoundscapes(w, newGetRequest().WithContext(userCtx))
		Expect(err).NotTo(HaveOccurred())
		var response struct {
			Soundscapes []soundscapes.Summary `json:"soundscapes"`
			Total       int                   `json:"total"`
		}
		Expect(json.Unmarshal(w.Body.Bytes(), &response)).To(Succeed())
		Expect(response.Total).To(Equal(1))
		Expect(response.Soundscapes[0].ID).To(Equal(scene.ID))
		Expect(response.Soundscapes[0].UnavailableSongCount).To(Equal(1))
	})

	It("rejects a malformed hash before touching the filesystem", func() {
		_, err := router.GetSoundscapeAsset(httptest.NewRecorder(), newGetRequest("hash=../../secret").WithContext(userCtx))
		Expect(err).To(MatchError(model.ErrValidation))
	})

	It("serves a sized WebP cover with conditional caching", func() {
		cover := largeWebP(GinkgoT())
		scene, err := router.soundscapes.SetCover(adminCtx, scene.ID, bytes.NewReader(cover))
		Expect(err).NotTo(HaveOccurred())
		w := httptest.NewRecorder()
		_, err = router.GetSoundscapeCover(w, newGetRequest("id="+scene.ID, "size=200").WithContext(userCtx))
		Expect(err).NotTo(HaveOccurred())
		Expect(w.Code).To(Equal(http.StatusOK))
		Expect(w.Header().Get("Content-Type")).To(Equal("image/webp"))
		resized, err := webp.Decode(w.Body)
		Expect(err).NotTo(HaveOccurred())
		Expect(resized.Bounds()).To(Equal(image.Rect(0, 0, 200, 120)))
		etag := w.Header().Get("ETag")
		Expect(etag).NotTo(BeEmpty())

		notModified := httptest.NewRecorder()
		r := newGetRequest("id="+scene.ID, "size=200").WithContext(userCtx)
		r.Header.Set("If-None-Match", etag)
		_, err = router.GetSoundscapeCover(notModified, r)
		Expect(err).NotTo(HaveOccurred())
		Expect(notModified.Code).To(Equal(http.StatusNotModified))
	})
})

func largeWebP(t GinkgoTInterface) []byte {
	t.Helper()
	var output bytes.Buffer
	Expect(webp.Encode(&output, image.NewNRGBA(image.Rect(0, 0, 400, 240)), webp.Options{Quality: 80})).To(Succeed())
	return output.Bytes()
}
