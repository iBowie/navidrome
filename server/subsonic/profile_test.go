package subsonic

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"

	"github.com/navidrome/navidrome/db"
	"github.com/navidrome/navidrome/model"
	"github.com/navidrome/navidrome/model/request"
	"github.com/navidrome/navidrome/persistence"
	"github.com/navidrome/navidrome/server/subsonic/responses"
	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"
)

var _ = Describe("bowProfile", func() {
	var api *Router
	var ds model.DataStore
	var ctx context.Context

	caller := model.User{ID: "caller", UserName: "carol"}

	profileReq := func(h func(http.ResponseWriter, *http.Request) (*responses.Subsonic, error), url string) *httptest.ResponseRecorder {
		r := httptest.NewRequest("GET", url, nil)
		r = r.WithContext(request.WithUser(GinkgoT().Context(), caller))
		w := httptest.NewRecorder()
		_, err := h(w, r)
		ExpectWithOffset(1, err).ToNot(HaveOccurred())
		return w
	}

	putUsers := func(users ...*model.User) {
		adminCtx := request.WithUser(ctx, model.User{IsAdmin: true})
		for _, u := range users {
			Expect(ds.User().Put(adminCtx, u)).To(Succeed())
		}
	}

	BeforeEach(func() {
		ctx = GinkgoT().Context()
		ds = persistence.New(db.Db())
		api = &Router{ds: ds}
	})

	Describe("SearchUsers", func() {
		It("matches by user name and display name, case-insensitive", func() {
			putUsers(
				&model.User{ID: "1", UserName: "Alice", Name: "Alice A"},
				&model.User{ID: "2", UserName: "bob", Name: "Robert"},
				&model.User{ID: "3", UserName: "carol"},
			)
			w := profileReq(api.SearchUsers, "/searchUsers?query=ali")
			var body struct {
				Users []struct {
					ID       string `json:"id"`
					Name     string `json:"name"`
					UserName string `json:"userName"`
				} `json:"users"`
			}
			Expect(json.NewDecoder(w.Body).Decode(&body)).To(Succeed())
			Expect(body.Users).To(HaveLen(1))
			Expect(body.Users[0].UserName).To(Equal("Alice"))
		})

		It("lists everyone with an empty query", func() {
			putUsers(
				&model.User{ID: "1", UserName: "alice"},
				&model.User{ID: "2", UserName: "bob"},
			)
			w := profileReq(api.SearchUsers, "/searchUsers?query=")
			Expect(w.Body.String()).To(ContainSubstring(`"userName":"alice"`))
			Expect(w.Body.String()).To(ContainSubstring(`"userName":"bob"`))
		})

		It("includes an avatarUrl from the email", func() {
			putUsers(&model.User{ID: "1", UserName: "alice", Email: "alice@example.com"})
			w := profileReq(api.SearchUsers, "/searchUsers?query=alice")
			Expect(w.Body.String()).To(ContainSubstring("gravatar.com/avatar/"))
		})
	})

	Describe("GetUserProfile", func() {
		It("resolves by id and by name", func() {
			putUsers(&model.User{ID: "1", UserName: "alice", Name: "Alice A"})
			Expect(profileReq(api.GetUserProfile, "/getUserProfile?user=1").Body.String()).To(ContainSubstring(`"name":"Alice A"`))
			Expect(profileReq(api.GetUserProfile, "/getUserProfile?user=ALICE").Body.String()).To(ContainSubstring(`"id":"1"`))
		})

		It("returns not-found for an unknown user", func() {
			r := httptest.NewRequest("GET", "/getUserProfile?user=nobody", nil)
			r = r.WithContext(request.WithUser(GinkgoT().Context(), caller))
			_, err := api.GetUserProfile(httptest.NewRecorder(), r)
			Expect(err).To(Equal(errUserNotFound))
		})
	})

	Describe("GetUserPlaylists", func() {
		It("returns only the target's public playlists", func() {
			putUsers(&model.User{ID: "1", UserName: "alice"}, &model.User{ID: "2", UserName: "bob"})
			aliceCtx := request.WithUser(ctx, model.User{ID: "1", UserName: "alice"})
			for _, pl := range []model.Playlist{
				{ID: "p1", Name: "Public mix", OwnerID: "1", Public: true},
				{ID: "p2", Name: "Secret mix", OwnerID: "1", Public: false},
			} {
				Expect(ds.Playlist().Put(aliceCtx, &pl)).To(Succeed())
			}
			bobCtx := request.WithUser(ctx, model.User{ID: "2", UserName: "bob"})
			pl := model.Playlist{ID: "p3", Name: "Other user", OwnerID: "2", Public: true}
			Expect(ds.Playlist().Put(bobCtx, &pl)).To(Succeed())

			w := profileReq(api.GetUserPlaylists, "/getUserPlaylists?user=1")
			body := w.Body.String()
			Expect(body).To(ContainSubstring("Public mix"))
			Expect(body).ToNot(ContainSubstring("Secret mix"))
			Expect(body).ToNot(ContainSubstring("Other user"))
		})
	})

	Describe("profileUser", func() {
		It("returns errUserNotFound for a missing user", func() {
			r := httptest.NewRequest("GET", "/getUserProfile?user=nobody", nil)
			r = r.WithContext(request.WithUser(GinkgoT().Context(), caller))
			_, err := api.profileUser(r)
			Expect(err).To(Equal(errUserNotFound))
		})

		It("prefers the id match over the name", func() {
			putUsers(
				&model.User{ID: "zzz", UserName: "alice"},
				&model.User{ID: "alice", UserName: "alice2"},
			)
			r := httptest.NewRequest("GET", "/getUserProfile?user=alice", nil)
			r = r.WithContext(request.WithUser(GinkgoT().Context(), caller))
			u, err := api.profileUser(r)
			Expect(err).ToNot(HaveOccurred())
			Expect(u.ID).To(Equal("alice"))
		})
	})
})
