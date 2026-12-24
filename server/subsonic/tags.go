package subsonic

import (
	"math"
	"net/http"
	"slices"
	"strings"
	"time"

	. "github.com/navidrome/navidrome/db/sqlb"
	"github.com/navidrome/navidrome/model"
	"github.com/navidrome/navidrome/persistence"
	"github.com/navidrome/navidrome/server/filter"
	"github.com/navidrome/navidrome/server/subsonic/responses"
	"github.com/navidrome/navidrome/utils/req"
	"github.com/navidrome/navidrome/utils/slice"
)

const favoriteTagCount = 6

type tagFilters struct {
	genres []string
	moods  []string
}

func tagFiltersFromRequest(r *http.Request) tagFilters {
	p := req.Params(r)
	return tagFilters{genres: p.Strings("genre"), moods: p.Strings("mood")}
}

func (f tagFilters) empty() bool {
	return len(f.genres) == 0 && len(f.moods) == 0
}

func (api *Router) GetTags(w http.ResponseWriter, r *http.Request) (*responses.Subsonic, error) {
	name := model.TagName(req.Params(r).StringOr("name", ""))
	if name != model.TagGenre && name != model.TagMood {
		return nil, newError(responses.ErrorMissingParameter, "name must be genre or mood")
	}
	libraryIDs, err := selectedMusicFolderIds(r, false)
	if err != nil {
		return nil, err
	}
	tags, err := api.ds.Tag().GetAll(r.Context(), name, model.QueryOptions{Sort: "name", Filters: Eq{"library_id": libraryIDs}})
	if err != nil {
		return nil, err
	}
	type entry struct {
		Name       string `json:"name"`
		SongCount  int    `json:"songCount"`
		AlbumCount int    `json:"albumCount"`
	}
	entries := slice.Map(tags, func(t model.Tag) entry {
		return entry{Name: t.TagValue, SongCount: t.SongCount, AlbumCount: t.AlbumCount}
	})
	return writeProfileJSON(w, r, map[string]any{"tags": entries})
}

func (api *Router) GetSongsByTags(w http.ResponseWriter, r *http.Request) (*responses.Subsonic, error) {
	filters := tagFiltersFromRequest(r)
	if filters.empty() {
		return nil, newError(responses.ErrorMissingParameter, "at least one genre or mood is required")
	}
	p := req.Params(r)
	opts := filter.SongsByTags(filters.genres, filters.moods)
	libraryIDs, err := selectedMusicFolderIds(r, false)
	if err != nil {
		return nil, err
	}
	opts = filter.ApplyLibraryFilter(opts, libraryIDs)
	opts.Offset = p.IntOr("offset", 0)
	opts.Max = min(p.IntOr("count", 100), 500)
	songs, err := api.ds.MediaFile().GetAll(r.Context(), opts)
	if err != nil {
		return nil, err
	}
	return writeProfileJSON(w, r, map[string]any{
		"songs": slice.MapWithArg(songs, r.Context(), childFromMediaFile),
	})
}

func (api *Router) GetAlbumsByTags(w http.ResponseWriter, r *http.Request) (*responses.Subsonic, error) {
	filters := tagFiltersFromRequest(r)
	if filters.empty() {
		return nil, newError(responses.ErrorMissingParameter, "at least one genre or mood is required")
	}
	p := req.Params(r)
	opts := filter.AlbumsByTags(filters.genres, filters.moods)
	libraryIDs, err := selectedMusicFolderIds(r, false)
	if err != nil {
		return nil, err
	}
	opts = filter.ApplyLibraryFilter(opts, libraryIDs)
	opts.Offset = p.IntOr("offset", 0)
	opts.Max = min(p.IntOr("size", 100), 500)
	albums, err := api.ds.Album().GetAll(r.Context(), opts)
	if err != nil {
		return nil, err
	}
	return writeProfileJSON(w, r, map[string]any{
		"albums": slice.MapWithArg(albums, r.Context(), buildAlbumID3),
	})
}

type tasteProfile struct {
	genres  map[string]float64
	moods   map[string]float64
	artists map[string]float64
}

func artistKey(song model.MediaFile) string {
	if song.ArtistID != "" {
		return song.ArtistID
	}
	return "name:" + song.Artist
}

func activityWeight(at *time.Time, now time.Time) float64 {
	if at == nil {
		return 0.25
	}
	days := max(now.Sub(*at).Hours()/24, 0)
	return 0.25 + 0.75*math.Exp2(-days/180)
}

func scoreTaste(songs model.MediaFiles, now time.Time) tasteProfile {
	profile := tasteProfile{genres: map[string]float64{}, moods: map[string]float64{}, artists: map[string]float64{}}
	for _, song := range songs {
		score := math.Log1p(float64(song.PlayCount)) * activityWeight(song.PlayDate, now)
		if song.Starred {
			score += 2 * activityWeight(song.StarredAt, now)
		}
		if score == 0 {
			continue
		}
		for _, name := range song.Tags.Values(model.TagGenre) {
			profile.genres[name] += score
		}
		for _, name := range song.Tags.Values(model.TagMood) {
			profile.moods[name] += score
		}
		if key := artistKey(song); key != "" && key != "name:" {
			profile.artists[key] += score
		}
	}
	return profile
}

func topScored(scores map[string]float64) []string {
	names := make([]string, 0, len(scores))
	for name, score := range scores {
		if name != "" && score > 0 {
			names = append(names, name)
		}
	}
	slices.SortFunc(names, func(a, b string) int {
		if scores[a] != scores[b] {
			return cmpFloat(scores[b], scores[a])
		}
		return strings.Compare(strings.ToLower(a), strings.ToLower(b))
	})
	return names[:min(favoriteTagCount, len(names))]
}

func cmpFloat(a, b float64) int {
	switch {
	case a < b:
		return -1
	case a > b:
		return 1
	default:
		return 0
	}
}

func (api *Router) annotatedSongs(r *http.Request, userID string) (model.MediaFiles, error) {
	ctx := persistence.WithAnnotationUser(r.Context(), userID)
	opts := filter.SongsByTags(nil, nil)
	libraryIDs, err := selectedMusicFolderIds(r, false)
	if err != nil {
		return nil, err
	}
	opts = filter.ApplyLibraryFilter(opts, libraryIDs)
	return api.ds.MediaFile().GetAll(ctx, opts)
}

func (api *Router) favoriteTags(r *http.Request, userID string) (tasteProfile, error) {
	songs, err := api.annotatedSongs(r, userID)
	if err != nil {
		return tasteProfile{}, err
	}
	return scoreTaste(songs, time.Now()), nil
}

func (api *Router) GetFavoriteTags(w http.ResponseWriter, r *http.Request) (*responses.Subsonic, error) {
	user, err := api.profileUser(r)
	if err != nil {
		return nil, err
	}
	profile, err := api.favoriteTags(r, user.ID)
	if err != nil {
		return nil, err
	}
	return writeProfileJSON(w, r, map[string]any{
		"genres": topScored(profile.genres),
		"moods":  topScored(profile.moods),
	})
}
