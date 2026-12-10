package nativeapi

import (
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"strconv"

	"github.com/go-chi/chi/v5"
	"github.com/navidrome/navidrome/core/soundscapes"
	"github.com/navidrome/navidrome/model"
)

const maxSoundscapeJSON = 2 << 20

func (api *Router) addSoundscapeRoutes(r chi.Router) {
	r.With(adminOnly).Group(func(r chi.Router) {
		r.Get("/soundscapes", api.listSoundscapes)
		r.Post("/soundscapes", api.createSoundscape)
		r.Get("/soundscapes/{id}", api.getSoundscape)
		r.Put("/soundscapes/{id}", api.updateSoundscape)
		r.Delete("/soundscapes/{id}", api.deleteSoundscape)
		r.Post("/soundscapes/{id}/duplicate", api.duplicateSoundscape)

		r.Get("/soundscape-assets", api.listSoundscapeAssets)
		r.Post("/soundscape-assets", api.uploadSoundscapeAsset)
		r.Get("/soundscape-assets/{id}", api.getSoundscapeAsset)
		r.Put("/soundscape-assets/{id}", api.updateSoundscapeAsset)
		r.Delete("/soundscape-assets/{id}", api.deleteSoundscapeAsset)
		r.Get("/soundscape-assets/{id}/usage", api.soundscapeAssetUsage)
		r.Get("/soundscape-assets/{id}/content", api.previewSoundscapeAsset)
		r.Put("/soundscape-assets/{id}/content", api.replaceSoundscapeAsset)

		r.Get("/soundscape-pools", api.listSoundscapePools)
		r.Post("/soundscape-pools", api.createSoundscapePool)
		r.Get("/soundscape-pools/{id}", api.getSoundscapePool)
		r.Put("/soundscape-pools/{id}", api.updateSoundscapePool)
		r.Delete("/soundscape-pools/{id}", api.deleteSoundscapePool)
		r.Get("/soundscape-pools/{id}/usage", api.soundscapePoolUsage)

		r.Put("/soundscape-covers/{id}", api.uploadSoundscapeCover)
		r.Delete("/soundscape-covers/{id}", api.deleteSoundscapeCover)
	})
}

func nativeSoundscapeQuery(r *http.Request) soundscapes.Query {
	offset, _ := strconv.Atoi(r.URL.Query().Get("offset"))
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	return soundscapes.Query{Text: r.URL.Query().Get("q"), Tags: r.URL.Query()["tag"], Offset: offset, Limit: limit}
}

func decodeSoundscapeJSON(w http.ResponseWriter, r *http.Request, target any) error {
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxSoundscapeJSON))
	if err := decoder.Decode(target); err != nil {
		return err
	}
	var extra any
	if err := decoder.Decode(&extra); !errors.Is(err, io.EOF) {
		return errors.New("body must contain one JSON value")
	}
	return nil
}

func soundscapeError(w http.ResponseWriter, r *http.Request, err error) {
	status := http.StatusInternalServerError
	switch {
	case errors.Is(err, model.ErrValidation):
		status = http.StatusBadRequest
	case errors.Is(err, model.ErrNotFound):
		status = http.StatusNotFound
	case errors.Is(err, soundscapes.ErrConflict), errors.Is(err, soundscapes.ErrInUse):
		status = http.StatusConflict
	}
	http.Error(w, err.Error(), status)
}

func (api *Router) listSoundscapes(w http.ResponseWriter, r *http.Request) {
	page, err := api.soundscapes.ListScenes(r.Context(), nativeSoundscapeQuery(r), true)
	if err != nil {
		soundscapeError(w, r, err)
		return
	}
	writeJSON(w, r, http.StatusOK, page)
}

func (api *Router) createSoundscape(w http.ResponseWriter, r *http.Request) {
	var scene soundscapes.Scene
	if err := decodeSoundscapeJSON(w, r, &scene); err != nil {
		http.Error(w, "invalid scene JSON: "+err.Error(), http.StatusBadRequest)
		return
	}
	saved, err := api.soundscapes.SaveScene(r.Context(), scene, "")
	if err != nil {
		soundscapeError(w, r, err)
		return
	}
	writeJSON(w, r, http.StatusCreated, saved)
}

func (api *Router) getSoundscape(w http.ResponseWriter, r *http.Request) {
	scene, err := api.soundscapes.Store.Scene(chi.URLParam(r, "id"))
	if err != nil {
		soundscapeError(w, r, err)
		return
	}
	writeJSON(w, r, http.StatusOK, scene)
}

func (api *Router) updateSoundscape(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Scene        soundscapes.Scene `json:"scene"`
		BaseRevision string            `json:"baseRevision"`
	}
	if err := decodeSoundscapeJSON(w, r, &request); err != nil {
		http.Error(w, "invalid scene update: "+err.Error(), http.StatusBadRequest)
		return
	}
	request.Scene.ID = chi.URLParam(r, "id")
	saved, err := api.soundscapes.SaveScene(r.Context(), request.Scene, request.BaseRevision)
	if err != nil {
		soundscapeError(w, r, err)
		return
	}
	writeJSON(w, r, http.StatusOK, saved)
}

func (api *Router) deleteSoundscape(w http.ResponseWriter, r *http.Request) {
	if err := api.soundscapes.Store.DeleteScene(chi.URLParam(r, "id")); err != nil {
		soundscapeError(w, r, err)
		return
	}
	writeJSON(w, r, http.StatusOK, map[string]string{"status": "ok"})
}

func (api *Router) duplicateSoundscape(w http.ResponseWriter, r *http.Request) {
	scene, err := api.soundscapes.DuplicateScene(r.Context(), chi.URLParam(r, "id"))
	if err != nil {
		soundscapeError(w, r, err)
		return
	}
	writeJSON(w, r, http.StatusCreated, scene)
}

func (api *Router) listSoundscapeAssets(w http.ResponseWriter, r *http.Request) {
	page, err := api.soundscapes.ListAssets(nativeSoundscapeQuery(r))
	if err != nil {
		soundscapeError(w, r, err)
		return
	}
	writeJSON(w, r, http.StatusOK, page)
}

func (api *Router) uploadSoundscapeAsset(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, soundscapes.MaxUploadBytes+(1<<20))
	if err := r.ParseMultipartForm(1 << 20); err != nil {
		http.Error(w, "invalid multipart upload: "+err.Error(), http.StatusBadRequest)
		return
	}
	file, header, err := r.FormFile("file")
	if err != nil {
		http.Error(w, "file part is required", http.StatusBadRequest)
		return
	}
	defer file.Close()
	var metadata soundscapes.Asset
	if value := r.FormValue("metadata"); value != "" {
		if err := json.Unmarshal([]byte(value), &metadata); err != nil {
			http.Error(w, "metadata must be an asset JSON object: "+err.Error(), http.StatusBadRequest)
			return
		}
	}
	asset, duplicate, err := api.soundscapes.CreateAsset(r.Context(), header.Filename, file, metadata)
	if err != nil {
		soundscapeError(w, r, err)
		return
	}
	writeJSON(w, r, http.StatusOK, map[string]any{"asset": asset, "duplicate": duplicate})
}

func (api *Router) getSoundscapeAsset(w http.ResponseWriter, r *http.Request) {
	asset, err := api.soundscapes.Store.Asset(chi.URLParam(r, "id"))
	if err != nil {
		soundscapeError(w, r, err)
		return
	}
	writeJSON(w, r, http.StatusOK, asset)
}

func (api *Router) updateSoundscapeAsset(w http.ResponseWriter, r *http.Request) {
	var metadata soundscapes.Asset
	if err := decodeSoundscapeJSON(w, r, &metadata); err != nil {
		http.Error(w, "invalid asset metadata: "+err.Error(), http.StatusBadRequest)
		return
	}
	asset, err := api.soundscapes.UpdateAsset(chi.URLParam(r, "id"), metadata)
	if err != nil {
		soundscapeError(w, r, err)
		return
	}
	writeJSON(w, r, http.StatusOK, asset)
}

func (api *Router) deleteSoundscapeAsset(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	if err := api.soundscapes.Store.DeleteAsset(id); err != nil {
		if errors.Is(err, soundscapes.ErrInUse) {
			usage, _ := api.soundscapes.Store.AssetUsage(id)
			writeJSON(w, r, http.StatusConflict, map[string]any{"error": err.Error(), "usedBy": usage})
			return
		}
		soundscapeError(w, r, err)
		return
	}
	writeJSON(w, r, http.StatusOK, map[string]string{"status": "ok"})
}

func (api *Router) soundscapeAssetUsage(w http.ResponseWriter, r *http.Request) {
	usage, err := api.soundscapes.Store.AssetUsage(chi.URLParam(r, "id"))
	if err != nil {
		soundscapeError(w, r, err)
		return
	}
	writeJSON(w, r, http.StatusOK, map[string]any{"usedBy": usage})
}

func (api *Router) previewSoundscapeAsset(w http.ResponseWriter, r *http.Request) {
	asset, err := api.soundscapes.Store.Asset(chi.URLParam(r, "id"))
	if err != nil {
		soundscapeError(w, r, err)
		return
	}
	file, info, err := api.soundscapes.Store.OpenBlob(asset)
	if err != nil {
		soundscapeError(w, r, err)
		return
	}
	defer file.Close()
	w.Header().Set("Content-Type", mime.TypeByExtension(asset.Extension))
	http.ServeContent(w, r, "", info.ModTime(), file)
}

func (api *Router) replaceSoundscapeAsset(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, soundscapes.MaxUploadBytes+1)
	filename := r.URL.Query().Get("filename")
	if filename == "" {
		filename = "upload.wav"
	}
	asset, err := api.soundscapes.ReplaceAsset(r.Context(), chi.URLParam(r, "id"), filename, r.Body,
		r.URL.Query().Get("confirmImpact") == "true")
	if err != nil {
		soundscapeError(w, r, err)
		return
	}
	writeJSON(w, r, http.StatusOK, asset)
}

func (api *Router) listSoundscapePools(w http.ResponseWriter, r *http.Request) {
	page, err := api.soundscapes.ListPools(nativeSoundscapeQuery(r))
	if err != nil {
		soundscapeError(w, r, err)
		return
	}
	writeJSON(w, r, http.StatusOK, page)
}

func (api *Router) createSoundscapePool(w http.ResponseWriter, r *http.Request) {
	var pool soundscapes.Pool
	if err := decodeSoundscapeJSON(w, r, &pool); err != nil {
		http.Error(w, "invalid pool JSON: "+err.Error(), http.StatusBadRequest)
		return
	}
	pool.ID = ""
	saved, err := api.soundscapes.SavePool(r.Context(), pool)
	if err != nil {
		soundscapeError(w, r, err)
		return
	}
	writeJSON(w, r, http.StatusCreated, saved)
}

func (api *Router) getSoundscapePool(w http.ResponseWriter, r *http.Request) {
	pool, err := api.soundscapes.Store.Pool(chi.URLParam(r, "id"))
	if err != nil {
		soundscapeError(w, r, err)
		return
	}
	writeJSON(w, r, http.StatusOK, pool)
}

func (api *Router) updateSoundscapePool(w http.ResponseWriter, r *http.Request) {
	var pool soundscapes.Pool
	if err := decodeSoundscapeJSON(w, r, &pool); err != nil {
		http.Error(w, "invalid pool JSON: "+err.Error(), http.StatusBadRequest)
		return
	}
	pool.ID = chi.URLParam(r, "id")
	saved, err := api.soundscapes.SavePool(r.Context(), pool)
	if err != nil {
		soundscapeError(w, r, err)
		return
	}
	writeJSON(w, r, http.StatusOK, saved)
}

func (api *Router) deleteSoundscapePool(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	if err := api.soundscapes.Store.DeletePool(id); err != nil {
		if errors.Is(err, soundscapes.ErrInUse) {
			usage, _ := api.soundscapes.Store.PoolUsage(id)
			writeJSON(w, r, http.StatusConflict, map[string]any{"error": err.Error(), "usedBy": usage})
			return
		}
		soundscapeError(w, r, err)
		return
	}
	writeJSON(w, r, http.StatusOK, map[string]string{"status": "ok"})
}

func (api *Router) soundscapePoolUsage(w http.ResponseWriter, r *http.Request) {
	usage, err := api.soundscapes.Store.PoolUsage(chi.URLParam(r, "id"))
	if err != nil {
		soundscapeError(w, r, err)
		return
	}
	writeJSON(w, r, http.StatusOK, map[string]any{"usedBy": usage})
}

func (api *Router) uploadSoundscapeCover(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, soundscapes.MaxCoverBytes+1)
	scene, err := api.soundscapes.SetCover(r.Context(), chi.URLParam(r, "id"), r.Body)
	if err != nil {
		soundscapeError(w, r, err)
		return
	}
	writeJSON(w, r, http.StatusOK, scene)
}

func (api *Router) deleteSoundscapeCover(w http.ResponseWriter, r *http.Request) {
	scene, err := api.soundscapes.RemoveCover(r.Context(), chi.URLParam(r, "id"))
	if err != nil {
		soundscapeError(w, r, err)
		return
	}
	writeJSON(w, r, http.StatusOK, scene)
}
