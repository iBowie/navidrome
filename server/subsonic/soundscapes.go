package subsonic

import (
	"bytes"
	"crypto/sha256"
	"fmt"
	"image"
	"image/draw"
	"io"
	"mime"
	"net/http"
	"strconv"
	"strings"

	"github.com/gen2brain/webp"
	"github.com/navidrome/navidrome/core/soundscapes"
	"github.com/navidrome/navidrome/model"
	"github.com/navidrome/navidrome/server/subsonic/responses"
	"github.com/navidrome/navidrome/utils/req"
	xdraw "golang.org/x/image/draw"
)

func soundscapeQuery(r *http.Request) soundscapes.Query {
	values := r.URL.Query()
	return soundscapes.Query{Text: values.Get("q"), Tags: values["tag"],
		Offset: req.Params(r).IntOr("offset", 0), Limit: req.Params(r).IntOr("limit", 50)}
}

func (api *Router) GetSoundscapes(w http.ResponseWriter, r *http.Request) (*responses.Subsonic, error) {
	page, err := api.soundscapes.ListScenes(r.Context(), soundscapeQuery(r), false)
	if err != nil {
		return nil, err
	}
	w.Header().Set("Cache-Control", "private, no-cache")
	return writeProfileJSON(w, r, map[string]any{"soundscapes": page.Items, "total": page.Total,
		"offset": page.Offset, "limit": page.Limit})
}

func (api *Router) GetSoundscape(w http.ResponseWriter, r *http.Request) (*responses.Subsonic, error) {
	id, err := req.Params(r).String("id")
	if err != nil {
		return nil, err
	}
	manifest, err := api.soundscapes.Resolve(r.Context(), id, true)
	if err != nil {
		return nil, err
	}
	etag := `"` + manifest.Revision + `"`
	w.Header().Set("ETag", etag)
	w.Header().Set("Cache-Control", "private, no-cache")
	if etagMatches(r.Header.Get("If-None-Match"), etag) {
		w.WriteHeader(http.StatusNotModified)
		return nil, nil
	}
	return writeProfileJSON(w, r, map[string]any{"soundscape": manifest})
}

func (api *Router) GetSoundscapeCover(w http.ResponseWriter, r *http.Request) (*responses.Subsonic, error) {
	id, err := req.Params(r).String("id")
	if err != nil {
		return nil, err
	}
	scene, err := api.soundscapes.Store.Scene(id)
	if err != nil || !scene.Published || scene.Cover == "" {
		return nil, model.ErrNotFound
	}
	size := req.Params(r).IntOr("size", 0)
	if size != 0 && size != 200 && size != 640 {
		return nil, newError(responses.ErrorGeneric, "size must be 0, 200, or 640")
	}
	file, info, err := api.soundscapes.Store.OpenCover(id)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	etagSource := fmt.Sprintf("%s:%s:%d", scene.ID, scene.Revision, size)
	etag := fmt.Sprintf(`"%x"`, sha256.Sum256([]byte(etagSource)))
	w.Header().Set("ETag", etag)
	w.Header().Set("Cache-Control", "private, no-cache")
	if etagMatches(r.Header.Get("If-None-Match"), etag) {
		w.WriteHeader(http.StatusNotModified)
		return nil, nil
	}
	w.Header().Set("Content-Type", "image/webp")
	if size == 0 {
		http.ServeContent(w, r, "", info.ModTime(), file)
		return nil, nil
	}
	data, err := io.ReadAll(io.LimitReader(file, soundscapes.MaxCoverBytes+1))
	if err != nil {
		return nil, err
	}
	resized, err := resizeSoundscapeCover(data, size)
	if err != nil {
		return nil, newError(responses.ErrorGeneric, "invalid WebP cover")
	}
	http.ServeContent(w, r, "", info.ModTime(), bytes.NewReader(resized))
	return nil, nil
}

func resizeSoundscapeCover(data []byte, size int) ([]byte, error) {
	source, err := webp.Decode(bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	bounds := source.Bounds()
	width, height := bounds.Dx(), bounds.Dy()
	if max(width, height) <= size {
		return data, nil
	}
	scale := float64(size) / float64(max(width, height))
	target := image.NewNRGBA(image.Rect(0, 0, max(1, int(float64(width)*scale)), max(1, int(float64(height)*scale))))
	xdraw.CatmullRom.Scale(target, target.Bounds(), source, bounds, draw.Src, nil)
	var out bytes.Buffer
	if err := webp.Encode(&out, target, webp.Options{Quality: 80}); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

func (api *Router) GetSoundscapeAsset(w http.ResponseWriter, r *http.Request) (*responses.Subsonic, error) {
	hash, err := req.Params(r).String("hash")
	if err != nil {
		return nil, err
	}
	asset, err := api.soundscapes.PublishedAsset(hash)
	if err != nil {
		return nil, err
	}
	file, info, err := api.soundscapes.Store.OpenBlob(asset)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	etag := `"` + asset.SHA256 + `"`
	w.Header().Set("ETag", etag)
	w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	w.Header().Set("Content-Type", soundscapeContentType(asset))
	w.Header().Set("Content-Length", strconv.FormatInt(asset.Bytes, 10))
	if etagMatches(r.Header.Get("If-None-Match"), etag) {
		w.WriteHeader(http.StatusNotModified)
		return nil, nil
	}
	http.ServeContent(w, r, "", info.ModTime(), file)
	return nil, nil
}

func soundscapeContentType(asset soundscapes.Asset) string {
	if contentType := mime.TypeByExtension(asset.Extension); contentType != "" {
		return contentType
	}
	return "application/octet-stream"
}

func etagMatches(header, etag string) bool {
	if strings.TrimSpace(header) == "*" {
		return true
	}
	for candidate := range strings.SplitSeq(header, ",") {
		candidate = strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(candidate), "W/"))
		if candidate == etag {
			return true
		}
	}
	return false
}
