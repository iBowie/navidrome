package subsonic

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"time"

	"github.com/navidrome/navidrome/db"
	"github.com/navidrome/navidrome/model"
	"github.com/navidrome/navidrome/model/request"
	"github.com/navidrome/navidrome/persistence"
	"github.com/navidrome/navidrome/persistence/persistencetest"
	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"
)

var _ = Describe("smart discovery and radio", func() {
	Describe("buildDailyMix", func() {
		It("builds a deterministic 70/30 mix without duplicate songs", func() {
			var songs model.MediaFiles
			for i := 0; i < 40; i++ {
				songs = append(songs, model.MediaFile{ID: fmt.Sprintf("discovery-%02d", i), ArtistID: fmt.Sprintf("artist-%02d", i),
					Tags: model.Tags{model.TagGenre: {"Rock"}, model.TagMood: {"Chill"}}})
			}
			for i := 0; i < 20; i++ {
				songs = append(songs, model.MediaFile{ID: fmt.Sprintf("familiar-%02d", i), ArtistID: fmt.Sprintf("familiar-artist-%02d", i),
					PlayCount: 3, Tags: model.Tags{model.TagGenre: {"Rock"}, model.TagMood: {"Chill"}}})
			}
			profile := tasteProfile{genres: map[string]float64{"Rock": 2}, moods: map[string]float64{"Chill": 1}, artists: map[string]float64{}}
			mix := buildDailyMix(songs, profile, "user", "2026-12-15")
			Expect(mix).To(HaveLen(30))
			discovery := 0
			ids := map[string]bool{}
			artists := map[string]int{}
			for _, song := range mix {
				if song.PlayCount <= 1 {
					discovery++
				}
				Expect(ids[song.ID]).To(BeFalse())
				ids[song.ID] = true
				artists[artistKey(song)]++
			}
			Expect(discovery).To(Equal(21))
			for _, count := range artists {
				Expect(count).To(BeNumerically("<=", 2))
			}
			again := buildDailyMix(songs, profile, "user", "2026-12-15")
			for i := range mix {
				Expect(again[i].ID).To(Equal(mix[i].ID))
			}
		})
	})

	Describe("endpoints", func() {
		var api *Router
		var ds model.DataStore
		var ctx context.Context
		var libraryID int
		var user model.User

		BeforeEach(func() {
			ctx = GinkgoT().Context()
			ds = persistence.New(db.Db())
			api = &Router{ds: ds}
			user = model.User{ID: "user", UserName: "user", IsAdmin: true}
			adminCtx := request.WithUser(ctx, model.User{IsAdmin: true})
			Expect(ds.User().Put(adminCtx, &user)).To(Succeed())
			ctx = request.WithUser(ctx, user)
			libraryID = persistencetest.SetLibraries(ctx, ds, "/library")[0]
		})

		putSongs := func(count int) {
			GinkgoHelper()
			Expect(ds.Tag().Add(ctx, libraryID, model.NewTag(model.TagMood, "Chill"))).To(Succeed())
			var songs model.MediaFiles
			for i := 0; i < count; i++ {
				songs = append(songs, model.MediaFile{ID: fmt.Sprintf("song-%02d", i), Title: fmt.Sprintf("Song %02d", i), LibraryID: libraryID,
					ArtistID: fmt.Sprintf("artist-%02d", i), Tags: model.Tags{model.TagMood: {"Chill"}}})
			}
			persistencetest.PutMediaFiles(ctx, ds, songs...)
		}

		It("persists the daily selection in user properties", func() {
			putSongs(40)
			call := func() []string {
				r := httptest.NewRequest(http.MethodGet, "/getSmartDailyMix", nil).WithContext(ctx)
				w := httptest.NewRecorder()
				_, err := api.GetSmartDailyMix(w, r)
				Expect(err).NotTo(HaveOccurred())
				var body struct {
					Songs []struct {
						ID string `json:"id"`
					} `json:"songs"`
				}
				Expect(json.Unmarshal(w.Body.Bytes(), &body)).To(Succeed())
				ids := make([]string, len(body.Songs))
				for i := range body.Songs {
					ids[i] = body.Songs[i].ID
				}
				return ids
			}
			first := call()
			Expect(first).To(HaveLen(30))
			Expect(ds.MediaFile().IncPlayCount(ctx, first[0], time.Now())).To(Succeed())
			Expect(call()).To(Equal(first))
			stored, err := ds.UserProps().Get(ctx, user.ID, dailyMixUserProp)
			Expect(err).NotTo(HaveOccurred())
			Expect(stored).To(ContainSubstring(`"songIds"`))
		})

		It("returns random radio matches while excluding every previously served id", func() {
			putSongs(3)
			r := httptest.NewRequest(http.MethodPost, "/getRadioSongs", strings.NewReader(`{"moods":["Chill"],"excludeIds":["song-00"],"count":10}`)).WithContext(ctx)
			w := httptest.NewRecorder()
			_, err := api.GetRadioSongs(w, r)
			Expect(err).NotTo(HaveOccurred())
			var body struct {
				Songs []struct {
					ID string `json:"id"`
				} `json:"songs"`
				Exhausted bool `json:"exhausted"`
			}
			Expect(json.Unmarshal(w.Body.Bytes(), &body)).To(Succeed())
			Expect(body.Songs).To(HaveLen(2))
			Expect(body.Exhausted).To(BeTrue())
			for _, song := range body.Songs {
				Expect(song.ID).NotTo(Equal("song-00"))
			}
		})
	})
})
