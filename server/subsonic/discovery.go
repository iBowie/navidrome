package subsonic

import (
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"math"
	"math/rand"
	"net/http"
	"slices"
	"time"

	. "github.com/navidrome/navidrome/db/sqlb"
	"github.com/navidrome/navidrome/model"
	"github.com/navidrome/navidrome/model/request"
	"github.com/navidrome/navidrome/server/filter"
	"github.com/navidrome/navidrome/server/subsonic/responses"
	"github.com/navidrome/navidrome/utils/req"
	"github.com/navidrome/navidrome/utils/slice"
)

const (
	dailyMixSize       = 30
	dailyDiscoverySize = 21
	dailyMixUserProp   = "bowplayer.smartDailyMix"
)

type storedDailyMix struct {
	Date    string   `json:"date"`
	SongIDs []string `json:"songIds"`
}

func recommendationScore(song model.MediaFile, profile tasteProfile) float64 {
	score := 0.5 * profile.artists[artistKey(song)]
	for _, name := range song.Tags.Values(model.TagGenre) {
		score += profile.genres[name]
	}
	for _, name := range song.Tags.Values(model.TagMood) {
		score += profile.moods[name]
	}
	return score
}

func dailySeed(userID, day string) *rand.Rand {
	sum := sha256.Sum256([]byte("bowplayer-discovery|" + userID + "|" + day))
	return rand.New(rand.NewSource(int64(binary.BigEndian.Uint64(sum[:8]))))
}

func buildDailyMix(songs model.MediaFiles, profile tasteProfile, userID, day string) model.MediaFiles {
	rng := dailySeed(userID, day)
	type candidate struct {
		song  model.MediaFile
		score float64
	}
	var discovery, familiar []candidate
	for _, song := range songs {
		score := recommendationScore(song, profile)
		if song.PlayCount > 1 || song.Starred {
			score += 0.25*math.Log1p(float64(song.PlayCount)) + 0.5*profile.artists[artistKey(song)]
			familiar = append(familiar, candidate{song: song, score: score})
		} else {
			discovery = append(discovery, candidate{song: song, score: score})
		}
	}
	rank := func(pool []candidate) {
		for i := range pool {
			pool[i].score = (pool[i].score + 0.05) * rng.Float64()
		}
		slices.SortFunc(pool, func(a, b candidate) int {
			return cmpFloat(b.score, a.score)
		})
	}
	rank(discovery)
	rank(familiar)

	picked := make(model.MediaFiles, 0, dailyMixSize)
	selected := map[string]bool{}
	artists := map[string]int{}
	take := func(pool []candidate, count int) {
		for pass := 0; pass < 2 && count > 0; pass++ {
			for _, c := range pool {
				if count == 0 {
					return
				}
				key := artistKey(c.song)
				if selected[c.song.ID] || pass == 0 && artists[key] >= 2 {
					continue
				}
				picked = append(picked, c.song)
				selected[c.song.ID] = true
				artists[key]++
				count--
			}
		}
	}
	take(discovery, dailyDiscoverySize)
	take(familiar, dailyMixSize-len(picked))
	if len(picked) < dailyMixSize {
		take(discovery, dailyMixSize-len(picked))
	}
	if len(picked) < dailyMixSize {
		take(familiar, dailyMixSize-len(picked))
	}
	rng.Shuffle(len(picked), func(i, j int) { picked[i], picked[j] = picked[j], picked[i] })
	return picked
}

func (api *Router) GetSmartDailyMix(w http.ResponseWriter, r *http.Request) (*responses.Subsonic, error) {
	user, ok := request.UserFrom(r.Context())
	if !ok {
		return nil, newError(responses.ErrorGeneric, "user not found")
	}
	day := time.Now().UTC().Format("2006-01-02")
	var saved storedDailyMix
	stored, err := api.ds.UserProps().DefaultGet(r.Context(), user.ID, dailyMixUserProp, "")
	if err != nil {
		return nil, err
	}
	if stored != "" {
		if err := json.Unmarshal([]byte(stored), &saved); err != nil {
			saved = storedDailyMix{}
		}
	}
	if saved.Date != day || len(saved.SongIDs) == 0 {
		songs, err := api.annotatedSongs(r, user.ID)
		if err != nil {
			return nil, err
		}
		profile := scoreTaste(songs, time.Now())
		mix := buildDailyMix(songs, profile, user.ID, day)
		saved = storedDailyMix{Date: day, SongIDs: slice.Map(mix, func(s model.MediaFile) string { return s.ID })}
		data, err := json.Marshal(saved)
		if err != nil {
			return nil, err
		}
		if err := api.ds.UserProps().Put(r.Context(), user.ID, dailyMixUserProp, string(data)); err != nil {
			return nil, err
		}
	}

	opts := filter.SongsByIDs(saved.SongIDs)
	libraryIDs, err := selectedMusicFolderIds(r, false)
	if err != nil {
		return nil, err
	}
	opts = filter.ApplyLibraryFilter(opts, libraryIDs)
	songs, err := api.ds.MediaFile().GetAll(r.Context(), opts)
	if err != nil {
		return nil, err
	}
	byID := map[string]model.MediaFile{}
	for _, song := range songs {
		byID[song.ID] = song
	}
	ordered := make(model.MediaFiles, 0, len(saved.SongIDs))
	for _, id := range saved.SongIDs {
		if song, ok := byID[id]; ok {
			ordered = append(ordered, song)
		}
	}
	return writeProfileJSON(w, r, map[string]any{
		"date":  day,
		"songs": slice.MapWithArg(ordered, r.Context(), childFromMediaFile),
	})
}

type radioSongsRequest struct {
	Genres     []string `json:"genres"`
	Moods      []string `json:"moods"`
	ExcludeIDs []string `json:"excludeIds"`
	Count      int      `json:"count"`
}

func (api *Router) GetRadioSongs(w http.ResponseWriter, r *http.Request) (*responses.Subsonic, error) {
	if r.Method != http.MethodPost {
		w.Header().Set("Allow", http.MethodPost)
		http.Error(w, "Method Not Allowed", http.StatusMethodNotAllowed)
		return nil, nil
	}
	var body radioSongsRequest
	r.Body = http.MaxBytesReader(w, r.Body, 8<<20)
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		return nil, newError(responses.ErrorGeneric, "invalid JSON request body")
	}
	filters := tagFilters{genres: body.Genres, moods: body.Moods}
	if filters.empty() {
		return nil, newError(responses.ErrorMissingParameter, "at least one genre or mood is required")
	}
	opts := filter.SongsByTags(filters.genres, filters.moods)
	if len(body.ExcludeIDs) > 0 {
		opts.Filters = And{opts.Filters, NotEq{"media_file.id": body.ExcludeIDs}}
	}
	libraryIDs, err := selectedMusicFolderIds(r, false)
	if err != nil {
		return nil, err
	}
	opts = filter.ApplyLibraryFilter(opts, libraryIDs)
	count := req.Params(r).IntOr("count", body.Count)
	if count == 0 {
		count = 20
	}
	opts.Max = min(max(count, 1), 100)
	opts.Sort = "random"
	songs, err := api.ds.MediaFile().GetAll(r.Context(), opts)
	if err != nil {
		return nil, err
	}
	return writeProfileJSON(w, r, map[string]any{
		"songs":     slice.MapWithArg(songs, r.Context(), childFromMediaFile),
		"exhausted": len(songs) < opts.Max,
	})
}
