package subsonic

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"time"

	"github.com/navidrome/navidrome/db"
	"github.com/navidrome/navidrome/model"
	"github.com/navidrome/navidrome/model/request"
	"github.com/navidrome/navidrome/persistence"
	"github.com/navidrome/navidrome/persistence/persistencetest"
	"github.com/navidrome/navidrome/server/subsonic/responses"
	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"
)

var _ = Describe("bowTags", func() {
	var api *Router
	var ds model.DataStore
	var ctx context.Context
	var libraryID int
	var user model.User

	BeforeEach(func() {
		ctx = GinkgoT().Context()
		ds = persistence.New(db.Db())
		api = &Router{ds: ds}
		user = model.User{ID: "caller", UserName: "caller", IsAdmin: true}
		ctx = request.WithUser(ctx, user)
		libraryID = persistencetest.SetLibraries(ctx, ds, "/library")[0]
	})

	putSongs := func(songs ...model.MediaFile) {
		GinkgoHelper()
		for i := range songs {
			songs[i].LibraryID = libraryID
			for _, name := range []model.TagName{model.TagGenre, model.TagMood} {
				for _, value := range songs[i].Tags.Values(name) {
					Expect(ds.Tag().Add(ctx, libraryID, model.NewTag(name, value))).To(Succeed())
				}
			}
		}
		persistencetest.PutMediaFiles(ctx, ds, songs...)
	}

	get := func(handler func(http.ResponseWriter, *http.Request) (*responses.Subsonic, error), url string) *httptest.ResponseRecorder {
		GinkgoHelper()
		r := httptest.NewRequest(http.MethodGet, url, nil).WithContext(ctx)
		w := httptest.NewRecorder()
		_, err := handler(w, r)
		Expect(err).NotTo(HaveOccurred())
		return w
	}

	Describe("GetSongsByTags", func() {
		It("uses OR within a category and AND between genres and moods", func() {
			putSongs(
				model.MediaFile{ID: "rock-chill", Title: "Rock Chill", Tags: model.Tags{model.TagGenre: {"Rock"}, model.TagMood: {"Chill"}}},
				model.MediaFile{ID: "rock-calm", Title: "Rock Calm", Tags: model.Tags{model.TagGenre: {"Rock"}, model.TagMood: {"Calm"}}},
				model.MediaFile{ID: "jazz-chill", Title: "Jazz Chill", Tags: model.Tags{model.TagGenre: {"Jazz"}, model.TagMood: {"Chill"}}},
				model.MediaFile{ID: "metal-chill", Title: "Metal Chill", Tags: model.Tags{model.TagGenre: {"Metal"}, model.TagMood: {"Chill"}}},
			)
			w := get(api.GetSongsByTags, "/getSongsByTags?genre=Rock&genre=Jazz&mood=Chill")
			var body struct {
				Songs []struct {
					ID string `json:"id"`
				} `json:"songs"`
			}
			Expect(json.Unmarshal(w.Body.Bytes(), &body)).To(Succeed())
			Expect(body.Songs).To(HaveLen(2))
			Expect([]string{body.Songs[0].ID, body.Songs[1].ID}).To(ConsistOf("rock-chill", "jazz-chill"))
		})

		It("rejects an unfiltered request", func() {
			r := httptest.NewRequest(http.MethodGet, "/getSongsByTags", nil).WithContext(ctx)
			_, err := api.GetSongsByTags(httptest.NewRecorder(), r)
			Expect(err).To(HaveOccurred())
		})
	})

	Describe("scoreTaste", func() {
		It("weights recent plays and likes more than old listening", func() {
			now := time.Date(2026, 12, 15, 0, 0, 0, 0, time.UTC)
			old := now.Add(-365 * 24 * time.Hour)
			recent := now.Add(-24 * time.Hour)
			profile := scoreTaste(model.MediaFiles{
				{Artist: "Old artist", PlayCount: 2, PlayDate: &old, Tags: model.Tags{model.TagGenre: {"Old"}}},
				{Artist: "New artist", PlayCount: 1, PlayDate: &recent, Tags: model.Tags{model.TagGenre: {"New"}}},
				{Artist: "Liked artist", Starred: true, StarredAt: &recent, Tags: model.Tags{model.TagMood: {"Liked"}}},
			}, now)
			Expect(topScored(profile.genres)).To(Equal([]string{"New", "Old"}))
			Expect(topScored(profile.moods)).To(Equal([]string{"Liked"}))
			Expect(profile.artists).To(HaveKey("name:Liked artist"))
		})

		It("returns at most six names in score order", func() {
			profile := tasteProfile{genres: map[string]float64{
				"One": 1, "Two": 2, "Three": 3, "Four": 4, "Five": 5, "Six": 6, "Seven": 7,
			}}
			Expect(topScored(profile.genres)).To(Equal([]string{"Seven", "Six", "Five", "Four", "Three", "Two"}))
		})
	})

	Describe("GetFavoriteTags", func() {
		It("uses the requested user's annotations", func() {
			target := model.User{ID: "target", UserName: "target"}
			adminCtx := request.WithUser(GinkgoT().Context(), model.User{IsAdmin: true})
			Expect(ds.User().Put(adminCtx, &target)).To(Succeed())
			Expect(ds.User().Put(adminCtx, &user)).To(Succeed())
			putSongs(
				model.MediaFile{ID: "target-song", Title: "Target", Tags: model.Tags{model.TagGenre: {"Rock"}, model.TagMood: {"Chill"}}},
				model.MediaFile{ID: "caller-song", Title: "Caller", Tags: model.Tags{model.TagGenre: {"Jazz"}, model.TagMood: {"Energetic"}}},
			)
			targetCtx := request.WithUser(GinkgoT().Context(), target)
			Expect(ds.MediaFile().IncPlayCount(targetCtx, "target-song", time.Now())).To(Succeed())
			Expect(ds.MediaFile().IncPlayCount(ctx, "caller-song", time.Now())).To(Succeed())

			w := get(api.GetFavoriteTags, "/getFavoriteTags?user=target")
			var body struct {
				Genres []string `json:"genres"`
				Moods  []string `json:"moods"`
			}
			Expect(json.Unmarshal(w.Body.Bytes(), &body)).To(Succeed())
			Expect(body.Genres).To(Equal([]string{"Rock"}))
			Expect(body.Moods).To(Equal([]string{"Chill"}))
		})
	})
})
