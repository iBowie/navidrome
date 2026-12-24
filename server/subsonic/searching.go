package subsonic

import (
	"context"
	"fmt"
	"maps"
	"net/http"
	"reflect"
	"slices"
	"strings"
	"time"

	"github.com/deluan/sanitize"
	"github.com/navidrome/navidrome/core/publicurl"
	. "github.com/navidrome/navidrome/db/sqlb"
	"github.com/navidrome/navidrome/log"
	"github.com/navidrome/navidrome/model"
	"github.com/navidrome/navidrome/server/subsonic/responses"
	"github.com/navidrome/navidrome/utils/req"
	"github.com/navidrome/navidrome/utils/slice"
	"golang.org/x/sync/errgroup"
)

type searchParams struct {
	query        string
	artistCount  int
	artistOffset int
	albumCount   int
	albumOffset  int
	songCount    int
	songOffset   int
}

func (api *Router) getSearchParams(r *http.Request) (*searchParams, error) {
	p := req.Params(r)
	sp := &searchParams{}
	sp.query = p.StringOr("query", `""`)
	sp.artistCount = p.IntOr("artistCount", 20)
	sp.artistOffset = p.IntOr("artistOffset", 0)
	sp.albumCount = p.IntOr("albumCount", 20)
	sp.albumOffset = p.IntOr("albumOffset", 0)
	sp.songCount = p.IntOr("songCount", 20)
	sp.songOffset = p.IntOr("songOffset", 0)
	return sp, nil
}

type searchFunc[T any] func(ctx context.Context, q string, options ...model.QueryOptions) (T, error)

func callSearch[T any](ctx context.Context, s searchFunc[T], q string, options model.QueryOptions, result *T) func() error {
	return func() error {
		// To the repository a Max of 0 or less means no limit, not an empty result.
		if options.Max <= 0 {
			return nil
		}
		typ := strings.TrimPrefix(reflect.TypeOf(*result).String(), "model.")
		var err error
		start := time.Now()
		*result, err = s(ctx, q, options)
		if err != nil {
			log.Error(ctx, "Error searching "+typ, "query", q, "elapsed", time.Since(start), err)
		} else {
			log.Trace(ctx, "Search for "+typ+" completed", "query", q, "elapsed", time.Since(start))
		}
		return nil
	}
}

func (api *Router) searchAll(ctx context.Context, sp *searchParams, musicFolderIds []int, lang string) (mediaFiles model.MediaFiles, albums model.Albums, artists model.Artists) {
	start := time.Now()
	q := sanitize.Accents(strings.ToLower(strings.TrimSuffix(sp.query, "*")))

	// Build options with offset/size/filters packed in
	songOpts := model.QueryOptions{Max: sp.songCount, Offset: sp.songOffset}
	albumOpts := model.QueryOptions{Max: sp.albumCount, Offset: sp.albumOffset}
	artistOpts := model.QueryOptions{Max: sp.artistCount, Offset: sp.artistOffset}

	if len(musicFolderIds) > 0 {
		songOpts.Filters = Eq{"library_id": musicFolderIds}
		albumOpts.Filters = Eq{"library_id": musicFolderIds}
		artistOpts.Filters = Eq{"library_id": musicFolderIds}
	}

	// Run searches in parallel. The errgroup cancels its context on Wait, so keep the caller's for later queries.
	g, gctx := errgroup.WithContext(ctx)
	g.Go(callSearch(gctx, api.ds.MediaFile().Search, q, songOpts, &mediaFiles))
	g.Go(callSearch(gctx, api.ds.Album().Search, q, albumOpts, &albums))
	g.Go(callSearch(gctx, api.ds.Artist().Search, q, artistOpts, &artists))
	err := g.Wait()
	if err == nil {
		log.Debug(ctx, fmt.Sprintf("Search resulted in %d songs, %d albums and %d artists",
			len(mediaFiles), len(albums), len(artists)), "query", sp.query, "elapsedTime", time.Since(start))
	} else {
		log.Warn(ctx, "Search was interrupted", "query", sp.query, "elapsedTime", time.Since(start), err)
	}
	if q != "" && validLang(lang) {
		lm, la, lr := api.localizedMatches(ctx, lang, q, musicFolderIds)
		mediaFiles = mergeLocalized(mediaFiles, lm, func(m model.MediaFile) string { return m.ID }, sp.songCount, sp.songOffset)
		albums = mergeLocalized(albums, la, func(a model.Album) string { return a.ID }, sp.albumCount, sp.albumOffset)
		artists = mergeLocalized(artists, lr, func(a model.Artist) string { return a.ID }, sp.artistCount, sp.artistOffset)
	}
	return mediaFiles, albums, artists
}

// localizedMatches (bowLocale) finds entities whose localized title/name/artist contains the query
// in the client's language. The regular search only sees the embedded tags, so these hits are
// merged in ahead of them.
func (api *Router) localizedMatches(ctx context.Context, lang, q string, musicFolderIds []int) (model.MediaFiles, model.Albums, model.Artists) {
	view := localization.view(lang)
	if emptyView(view) {
		return nil, nil, nil
	}
	matches := func(kind string, keys ...string) []string {
		byID := view.entities[kind]
		var ids []string
		for _, id := range slices.Sorted(maps.Keys(byID)) {
			for _, key := range keys {
				if value, ok := byID[id][key]; ok && strings.Contains(sanitize.Accents(strings.ToLower(value)), q) {
					ids = append(ids, id)
					break
				}
			}
		}
		return ids
	}
	inLibrary := func(libraryID int) bool {
		return len(musicFolderIds) == 0 || slices.Contains(musicFolderIds, libraryID)
	}
	var mediaFiles model.MediaFiles
	for _, id := range matches("songs", "title", "artist") {
		if mf, err := api.ds.MediaFile().Get(ctx, id); err == nil && inLibrary(mf.LibraryID) {
			mediaFiles = append(mediaFiles, *mf)
		}
	}
	var albums model.Albums
	for _, id := range matches("albums", "name", "artist") {
		if al, err := api.ds.Album().Get(ctx, id); err == nil && inLibrary(al.LibraryID) {
			albums = append(albums, *al)
		}
	}
	var artists model.Artists
	for _, id := range matches("artists", "name") {
		// Artists span libraries, so membership is checked through the repo's library_id filter.
		filters := Sqlizer(Eq{"id": id})
		if len(musicFolderIds) > 0 {
			filters = And{filters, Eq{"library_id": musicFolderIds}}
		}
		if ars, err := api.ds.Artist().GetAll(ctx, model.QueryOptions{Filters: filters}); err == nil && len(ars) > 0 {
			artists = append(artists, ars[0])
		}
	}
	return mediaFiles, albums, artists
}

// mergeLocalized puts the localized hits first, drops duplicates from the regular results and
// keeps the page size. Merging is skipped on later pages, where the regular results already
// account for the offset.
func mergeLocalized[T any](regular, localized []T, id func(T) string, max, offset int) []T {
	if len(localized) == 0 || offset != 0 {
		return regular
	}
	seen := make(map[string]bool, len(localized))
	merged := make([]T, 0, len(localized)+len(regular))
	for _, item := range localized {
		seen[id(item)] = true
		merged = append(merged, item)
	}
	for _, item := range regular {
		if !seen[id(item)] {
			merged = append(merged, item)
		}
	}
	if max > 0 && len(merged) > max {
		merged = merged[:max]
	}
	return merged
}

func (api *Router) Search2(r *http.Request) (*responses.Subsonic, error) {
	ctx := r.Context()
	sp, err := api.getSearchParams(r)
	if err != nil {
		return nil, err
	}

	// Get optional library IDs from musicFolderId parameter
	musicFolderIds, err := selectedMusicFolderIds(r, false)
	if err != nil {
		return nil, err
	}
	mfs, als, as := api.searchAll(ctx, sp, musicFolderIds, requestLang(r))

	response := newResponse()
	searchResult2 := &responses.SearchResult2{}
	searchResult2.Artist = slice.Map(as, func(artist model.Artist) responses.Artist {
		a := responses.Artist{
			Id:         artist.ID,
			Name:       artist.Name,
			UserRating: int32(artist.Rating),
			CoverArt:   coverArtOrEmpty(artist.CoverArtID(), artist.ImageAbsent),
		}
		if !artist.ImageAbsent {
			a.ArtistImageUrl = publicurl.ImageURL(ctx, artist.CoverArtID(), 600)
		}
		if artist.Starred {
			a.Starred = artist.StarredAt
		}
		return a
	})
	searchResult2.Album = slice.MapWithArg(als, ctx, childFromAlbum)
	searchResult2.Song = slice.MapWithArg(mfs, ctx, childFromMediaFile)
	response.SearchResult2 = searchResult2
	return response, nil
}

func (api *Router) Search3(r *http.Request) (*responses.Subsonic, error) {
	ctx := r.Context()
	sp, err := api.getSearchParams(r)
	if err != nil {
		return nil, err
	}

	// Get optional library IDs from musicFolderId parameter
	musicFolderIds, err := selectedMusicFolderIds(r, false)
	if err != nil {
		return nil, err
	}
	mfs, als, as := api.searchAll(ctx, sp, musicFolderIds, requestLang(r))

	response := newResponse()
	searchResult3 := &responses.SearchResult3{}
	searchResult3.Artist = slice.MapWithArg(as, r, toArtistID3)
	searchResult3.Album = slice.MapWithArg(als, ctx, buildAlbumID3)
	searchResult3.Song = slice.MapWithArg(mfs, ctx, childFromMediaFile)
	response.SearchResult3 = searchResult3
	return response, nil
}
