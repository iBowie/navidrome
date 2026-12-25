package nativeapi

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"mime/multipart"
	"net/http"
	"net/http/httptest"

	"github.com/navidrome/navidrome/conf"
	"github.com/navidrome/navidrome/consts"
	"github.com/navidrome/navidrome/core/auth"
	"github.com/navidrome/navidrome/core/ffmpeg"
	"github.com/navidrome/navidrome/core/soundscapes"
	"github.com/navidrome/navidrome/db"
	"github.com/navidrome/navidrome/model"
	"github.com/navidrome/navidrome/persistence"
	"github.com/navidrome/navidrome/server"
	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"
)

type soundscapeTestProber struct{}

func (soundscapeTestProber) ProbeAudioStream(context.Context, string) (*ffmpeg.AudioProbeResult, error) {
	return &ffmpeg.AudioProbeResult{Codec: "flac", SampleRate: 48000, Channels: 2, DurationMs: 1000}, nil
}

var _ = Describe("Soundscape native endpoints", func() {
	var (
		ctx          context.Context
		router       *Router
		handler      http.Handler
		adminToken   string
		regularToken string
		asset        soundscapes.Asset
	)

	request := func(method, path, token, contentType string, body *bytes.Buffer) *httptest.ResponseRecorder {
		GinkgoHelper()
		var reader *bytes.Reader
		if body == nil {
			reader = bytes.NewReader(nil)
		} else {
			reader = bytes.NewReader(body.Bytes())
		}
		req := httptest.NewRequestWithContext(ctx, method, path, reader)
		req.Header.Set(consts.UIAuthorizationHeader, "Bearer "+token)
		if contentType != "" {
			req.Header.Set("Content-Type", contentType)
		}
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, req)
		return response
	}

	BeforeEach(func() {
		ctx = GinkgoT().Context()
		conf.Update(func(c *conf.Options) {
			c.SoundscapeFolder = conf.NewDir(GinkgoT().TempDir())
			c.EnableSharing = false
		})
		ds := persistence.New(db.Db())
		admin := model.User{ID: "admin", UserName: "admin", IsAdmin: true, NewPassword: "admin-password"}
		regular := model.User{ID: "regular", UserName: "regular", NewPassword: "regular-password"}
		putUsers(ctx, ds, &admin, &regular)
		auth.Init(ctx, ds)
		router = newTestRouter(ds, nil, nil, nil)
		handler = server.JWTVerifier(router)
		router.soundscapes = soundscapes.NewService(ds, router.soundscapes.Store, soundscapeTestProber{})
		var err error
		adminToken, err = auth.CreateToken(&admin)
		Expect(err).NotTo(HaveOccurred())
		regularToken, err = auth.CreateToken(&regular)
		Expect(err).NotTo(HaveOccurred())

		var body bytes.Buffer
		writer := multipart.NewWriter(&body)
		file, err := writer.CreateFormFile("file", "rain.flac")
		Expect(err).NotTo(HaveOccurred())
		_, err = file.Write([]byte("audio-bytes"))
		Expect(err).NotTo(HaveOccurred())
		Expect(writer.WriteField("metadata", `{"name":"Rain","tags":["weather:rain"]}`)).To(Succeed())
		Expect(writer.Close()).To(Succeed())
		response := request(http.MethodPost, "/soundscape-assets", adminToken, writer.FormDataContentType(), &body)
		Expect(response.Code).To(Equal(http.StatusOK))
		var payload struct {
			Asset     soundscapes.Asset `json:"asset"`
			Duplicate bool              `json:"duplicate"`
		}
		Expect(json.Unmarshal(response.Body.Bytes(), &payload)).To(Succeed())
		Expect(payload.Duplicate).To(BeFalse())
		asset = payload.Asset
	})

	It("rejects every editor route for non-administrators", func() {
		for _, route := range []string{"/soundscapes", "/soundscape-assets", "/soundscape-pools"} {
			response := request(http.MethodGet, route, regularToken, "", nil)
			Expect(response.Code).To(Equal(http.StatusForbidden), route)
		}
		response := request(http.MethodPost, "/soundscapes", regularToken, "application/json", bytes.NewBufferString(`{}`))
		Expect(response.Code).To(Equal(http.StatusForbidden))
	})

	It("creates scenes and returns 409 for stale updates", func() {
		scene := soundscapes.Scene{Name: "Forest", Published: true, Voices: []soundscapes.Voice{{
			Key: "rain", Kind: "ambient", Sound: &soundscapes.SoundRef{Asset: asset.ID},
		}}}
		body, err := json.Marshal(scene)
		Expect(err).NotTo(HaveOccurred())
		createdResponse := request(http.MethodPost, "/soundscapes", adminToken, "application/json", bytes.NewBuffer(body))
		Expect(createdResponse.Code).To(Equal(http.StatusCreated))
		var saved soundscapes.Scene
		Expect(json.Unmarshal(createdResponse.Body.Bytes(), &saved)).To(Succeed())
		Expect(saved.ID).NotTo(BeEmpty())
		Expect(saved.Revision).To(MatchRegexp("^[0-9a-f]{64}$"))

		saved.Name = "Stale edit"
		update, err := json.Marshal(map[string]any{"scene": saved, "baseRevision": "stale"})
		Expect(err).NotTo(HaveOccurred())
		conflict := request(http.MethodPut, "/soundscapes/"+saved.ID, adminToken, "application/json", bytes.NewBuffer(update))
		Expect(conflict.Code).To(Equal(http.StatusConflict))
		current, err := router.soundscapes.Store.Scene(saved.ID)
		Expect(err).NotTo(HaveOccurred())
		Expect(current.Name).To(Equal("Forest"))
	})

	It("returns usedBy when deletion would break a scene", func() {
		scene := soundscapes.Scene{Name: "Forest", Voices: []soundscapes.Voice{{
			Key: "rain", Kind: "ambient", Sound: &soundscapes.SoundRef{Asset: asset.ID},
		}}}
		body, err := json.Marshal(scene)
		Expect(err).NotTo(HaveOccurred())
		created := request(http.MethodPost, "/soundscapes", adminToken, "application/json", bytes.NewBuffer(body))
		Expect(created.Code).To(Equal(http.StatusCreated))

		response := request(http.MethodDelete, "/soundscape-assets/"+asset.ID, adminToken, "", nil)
		Expect(response.Code).To(Equal(http.StatusConflict))
		var payload struct {
			UsedBy soundscapes.Usage `json:"usedBy"`
		}
		Expect(json.Unmarshal(response.Body.Bytes(), &payload)).To(Succeed())
		Expect(payload.UsedBy.Scenes).To(HaveLen(1))
	})

	It("deduplicates an identical multipart upload", func() {
		var body bytes.Buffer
		writer := multipart.NewWriter(&body)
		file, err := writer.CreateFormFile("file", "copy.flac")
		Expect(err).NotTo(HaveOccurred())
		_, err = file.Write([]byte("audio-bytes"))
		Expect(err).NotTo(HaveOccurred())
		Expect(writer.Close()).To(Succeed())
		response := request(http.MethodPost, "/soundscape-assets", adminToken, writer.FormDataContentType(), &body)
		Expect(response.Code).To(Equal(http.StatusOK))
		var payload struct {
			Asset     soundscapes.Asset `json:"asset"`
			Duplicate bool              `json:"duplicate"`
		}
		Expect(json.Unmarshal(response.Body.Bytes(), &payload)).To(Succeed())
		Expect(payload.Duplicate).To(BeTrue())
		Expect(payload.Asset.ID).To(Equal(asset.ID))
	})

	It("stages portable music until unavailable songs are explicitly relinked", func() {
		ds := persistence.New(db.Db())
		Expect(ds.MediaFile().Put(ctx, &model.MediaFile{ID: "replacement-song", LibraryID: model.DefaultLibraryID,
			Path: "replacement.mp3", Title: "Replacement"})).To(Succeed())
		scene := soundscapes.Scene{FormatVersion: 1, Name: "Portable", Voices: []soundscapes.Voice{{
			Key: "music", Kind: "music", Tracks: []soundscapes.Track{{Song: "missing-song"}}, Order: "sequential",
		}}}
		var body bytes.Buffer
		archive := zip.NewWriter(&body)
		manifest, err := archive.Create("manifest.json")
		Expect(err).NotTo(HaveOccurred())
		Expect(json.NewEncoder(manifest).Encode(scene)).To(Succeed())
		Expect(archive.Close()).To(Succeed())
		response := request(http.MethodPost, "/soundscapes/import?optimize=false", adminToken, "application/zip", &body)
		Expect(response.Code).To(Equal(http.StatusAccepted))
		var accepted struct {
			Job soundscapes.ImportJob `json:"job"`
		}
		Expect(json.Unmarshal(response.Body.Bytes(), &accepted)).To(Succeed())
		Eventually(func() string {
			response := request(http.MethodGet, "/soundscape-jobs/"+accepted.Job.ID, adminToken, "", nil)
			var job soundscapes.ImportJob
			Expect(json.Unmarshal(response.Body.Bytes(), &job)).To(Succeed())
			return job.State
		}).Should(Equal("waitingForRelink"))
		relinks, err := json.Marshal(map[string]any{"relinks": map[string]string{"missing-song": "replacement-song"}})
		Expect(err).NotTo(HaveOccurred())
		response = request(http.MethodPost, "/soundscape-import/"+accepted.Job.ID+"/relink", adminToken, "application/json", bytes.NewBuffer(relinks))
		Expect(response.Code).To(Equal(http.StatusOK))
		var completed soundscapes.ImportJob
		Expect(json.Unmarshal(response.Body.Bytes(), &completed)).To(Succeed())
		Expect(completed.State).To(Equal("complete"))
		Expect(completed.SceneIDs).To(HaveLen(1))
		saved, err := router.soundscapes.Store.Scene(completed.SceneIDs[0])
		Expect(err).NotTo(HaveOccurred())
		Expect(saved.Voices[0].Tracks[0].Song).To(Equal("replacement-song"))
		Expect(saved.Published).To(BeFalse())
	})
})
