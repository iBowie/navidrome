package subsonic

import (
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/navidrome/navidrome/conf"
	"github.com/navidrome/navidrome/log"
	"github.com/navidrome/navidrome/server/subsonic/responses"
	"github.com/navidrome/navidrome/utils/req"
)

const loopsTTL = 30 * time.Second

type songLoop struct {
	Name   string   `json:"name"`
	Start  float64  `json:"start"`
	End    float64  `json:"end"`
	Rating *float64 `json:"rating,omitempty"`
}

type SongLoop = songLoop

type loopsView struct {
	loadedAt time.Time
	byID     map[string][]songLoop
}

type loopsStore struct {
	mu    sync.Mutex
	view_ *loopsView
}

var songLoopsStore loopsStore

func loopsFile(id string) string {
	return filepath.Join(conf.Server().DataFolder.String(), "loops", id+".json")
}

func (s *loopsStore) load() *loopsView {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.view_ != nil && time.Since(s.view_.loadedAt) < loopsTTL {
		return s.view_
	}
	v := &loopsView{byID: map[string][]songLoop{}}
	entries, err := os.ReadDir(filepath.Dir(loopsFile("")))
	if err == nil {
		for _, e := range entries {
			id, ok := strings.CutSuffix(e.Name(), ".json")
			if !ok {
				continue
			}
			data, err := os.ReadFile(loopsFile(id))
			if err != nil {
				continue
			}
			var doc struct {
				Loops []songLoop `json:"loops"`
			}
			if json.Unmarshal(data, &doc) == nil && len(doc.Loops) > 0 {
				v.byID[id] = doc.Loops
			}
		}
	}
	s.view_ = v
	return v
}

func (s *loopsStore) drop() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.view_ = nil
}

func ReadSongLoops(ids []string) map[string][]SongLoop {
	view := songLoopsStore.load()
	out := map[string][]SongLoop{}
	for _, id := range ids {
		if !validID(id) {
			continue
		}
		if loops, ok := view.byID[id]; ok {
			out[id] = loops
		}
	}
	return out
}

func (api *Router) GetSongLoops(w http.ResponseWriter, r *http.Request) (*responses.Subsonic, error) {
	ids := r.URL.Query()["ids"]
	if len(ids) == 0 {
		if csv, err := req.Params(r).String("ids"); err == nil {
			ids = strings.Split(csv, ",")
		}
	}
	if len(ids) > 500 {
		return nil, newError(responses.ErrorGeneric, "at most 500 ids per call")
	}
	w.Header().Set("Cache-Control", "private, max-age=60")
	return writeProfileJSON(w, r, map[string]any{"loops": ReadSongLoops(ids)})
}

func WriteSongLoops(songID string, loops []songLoop) error {
	if !validID(songID) {
		return errors.New("invalid id")
	}
	for _, loop := range loops {
		if strings.TrimSpace(loop.Name) == "" || math.IsNaN(loop.Start) || math.IsNaN(loop.End) ||
			math.IsInf(loop.Start, 0) || math.IsInf(loop.End, 0) || loop.Start < 0 || loop.End <= loop.Start {
			return errors.New("every loop needs a name and 0 <= start < end")
		}
		if loop.Rating != nil && (*loop.Rating < 0 || *loop.Rating > 100 || math.IsNaN(*loop.Rating) || math.IsInf(*loop.Rating, 0)) {
			return errors.New("rating must be between 0 and 100")
		}
	}
	if len(loops) == 0 {
		if err := os.Remove(loopsFile(songID)); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
	} else {
		out, err := json.Marshal(map[string]any{"loops": loops})
		if err != nil {
			return err
		}
		if err := writeJSONAtomic(loopsFile(songID), out); err != nil {
			return err
		}
	}
	songLoopsStore.drop()
	return nil
}

func (api *Router) SaveSongLoops(w http.ResponseWriter, r *http.Request) (*responses.Subsonic, error) {
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 2<<20))
	if err != nil {
		return nil, newError(responses.ErrorGeneric, "reading body: "+err.Error())
	}
	var doc struct {
		ID    string     `json:"id"`
		Loops []songLoop `json:"loops"`
	}
	if err := json.Unmarshal(data, &doc); err != nil {
		return nil, newError(responses.ErrorGeneric, "body must be {id, loops}: "+err.Error())
	}
	if err := WriteSongLoops(doc.ID, doc.Loops); err != nil {
		return nil, newError(responses.ErrorGeneric, err.Error())
	}
	log.Info(r, "Song loops saved", "id", doc.ID, "loops", len(doc.Loops))
	return nil, nil
}
