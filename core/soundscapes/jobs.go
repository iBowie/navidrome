package soundscapes

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"time"

	"github.com/google/uuid"
	"github.com/navidrome/navidrome/model"
)

type ImportJob struct {
	ID              string    `json:"id"`
	Kind            string    `json:"kind"`
	State           string    `json:"state"`
	Progress        int       `json:"progress"`
	Message         string    `json:"message,omitempty"`
	SceneIDs        []string  `json:"sceneIds,omitempty"`
	AssetID         string    `json:"assetId,omitempty"`
	UnresolvedSongs []string  `json:"unresolvedSongs,omitempty"`
	Scenes          []Summary `json:"scenes,omitempty"`
	CreatedAt       time.Time `json:"createdAt"`
	UpdatedAt       time.Time `json:"updatedAt"`

	archivePath string
	plan        *importPlan
	plans       []*importPlan
}

type importPlan struct {
	root      string
	scene     Scene
	coverPath string
}

func (s *Service) StageUpload(reader io.Reader, filename string, maximum int64) (string, error) {
	if err := s.Store.ensure(); err != nil {
		return "", err
	}
	directory := filepath.Join(s.Store.root, "incoming", uuid.NewString())
	if err := os.MkdirAll(directory, 0700); err != nil {
		return "", err
	}
	name := filepath.Join(directory, filepath.Base(filename))
	file, err := os.OpenFile(name, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return "", err
	}
	written, copyErr := io.Copy(file, io.LimitReader(reader, maximum+1))
	if copyErr == nil && written > maximum {
		copyErr = validationError("upload exceeds %d bytes", maximum)
	}
	if copyErr == nil {
		copyErr = file.Sync()
	}
	if closeErr := file.Close(); copyErr == nil {
		copyErr = closeErr
	}
	if copyErr != nil {
		_ = os.RemoveAll(directory)
		return "", copyErr
	}
	return name, nil
}

func (s *Service) StartImport(archivePath string, optimize bool) ImportJob {
	job := &ImportJob{ID: uuid.NewString(), Kind: "import", State: "processing", Progress: 0,
		Message: "Reading archive", CreatedAt: time.Now().UTC(), archivePath: archivePath}
	job.UpdatedAt = job.CreatedAt
	s.jobsMu.Lock()
	if s.jobs == nil {
		s.jobs = map[string]*ImportJob{}
	}
	s.jobs[job.ID] = job
	s.jobsMu.Unlock()
	go s.runImport(job, optimize)
	return *job
}

func (s *Service) StartAssetOptimization(filePath, filename string, metadata Asset) ImportJob {
	job := &ImportJob{ID: uuid.NewString(), Kind: "asset", State: "processing", Progress: 0,
		Message: "Optimizing " + filename, CreatedAt: time.Now().UTC(), archivePath: filePath}
	job.UpdatedAt = job.CreatedAt
	s.jobsMu.Lock()
	if s.jobs == nil {
		s.jobs = map[string]*ImportJob{}
	}
	s.jobs[job.ID] = job
	s.jobsMu.Unlock()
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Minute)
		defer cancel()
		asset, _, err := s.CreateAssetFromFile(ctx, filePath, filename, metadata, true)
		if err != nil {
			s.failJob(job, err)
		} else {
			s.updateJob(job, func(job *ImportJob) {
				job.State = "complete"
				job.Progress = 100
				job.Message = "Asset ready"
				job.AssetID = asset.ID
			})
		}
		_ = os.Remove(filePath)
	}()
	return *job
}

func (s *Service) runImport(job *ImportJob, optimize bool) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Hour)
	defer cancel()
	defer func() {
		current, _ := s.Job(job.ID)
		if current.State != "waitingForRelink" && current.State != "waitingForReview" {
			_ = os.RemoveAll(filepath.Dir(job.archivePath))
		}
	}()
	root := filepath.Join(filepath.Dir(job.archivePath), "files")
	if err := extractArchive(job.archivePath, root); err != nil {
		s.failJob(job, err)
		return
	}
	s.updateJob(job, func(job *ImportJob) {
		job.Progress = 15
		job.Message = "Converting sound library"
	})
	var plan *importPlan
	var err error
	if _, statErr := os.Stat(filepath.Join(root, "manifest.json")); statErr == nil {
		plan, err = s.importPortable(ctx, root, optimize)
	} else {
		var plans []*importPlan
		plans, err = s.importLegacy(ctx, root, optimize)
		if err == nil {
			summaries := make([]Summary, 0, len(plans))
			for _, imported := range plans {
				manifest, validationErr := s.ResolveScene(ctx, imported.scene)
				if validationErr != nil {
					err = validationErr
					break
				}
				summaries = append(summaries, manifestSummary(manifest, true))
			}
			if err == nil {
				s.updateJob(job, func(job *ImportJob) {
					job.State = "waitingForReview"
					job.Progress = 90
					job.Message = "Review converted scenes before committing"
					job.Scenes = summaries
					job.plans = plans
				})
				return
			}
		}
	}
	if err != nil {
		s.failJob(job, err)
		return
	}
	unresolved, err := s.unresolvedSongs(ctx, plan.scene)
	if err != nil {
		s.failJob(job, err)
		return
	}
	if len(unresolved) > 0 {
		plan.root = root
		s.updateJob(job, func(job *ImportJob) {
			job.State = "waitingForRelink"
			job.Progress = 90
			job.Message = "Choose replacements for unavailable music"
			job.UnresolvedSongs = unresolved
			job.plan = plan
		})
		return
	}
	if err := s.commitImportPlan(ctx, plan); err != nil {
		s.failJob(job, err)
		return
	}
	s.updateJob(job, func(job *ImportJob) {
		job.State = "complete"
		job.Progress = 100
		job.Message = "Soundscape imported"
		job.SceneIDs = []string{plan.scene.ID}
	})
}

func (s *Service) unresolvedSongs(ctx context.Context, scene Scene) ([]string, error) {
	ids := map[string]bool{}
	for _, voice := range scene.Voices {
		for _, track := range voice.Tracks {
			if track.Song != "" {
				ids[track.Song] = true
			}
		}
	}
	if len(ids) > 0 && s.ds == nil {
		return nil, errors.New("soundscape song repository is not configured")
	}
	unresolved := []string{}
	for id := range ids {
		if _, err := s.ds.MediaFile().Get(ctx, id); err != nil {
			if !errors.Is(err, model.ErrNotFound) {
				return nil, err
			}
			unresolved = append(unresolved, id)
		}
	}
	sort.Strings(unresolved)
	return unresolved, nil
}

func (s *Service) CommitLegacyImport(ctx context.Context, id string) (ImportJob, error) {
	s.jobsMu.Lock()
	job, ok := s.jobs[id]
	if !ok {
		s.jobsMu.Unlock()
		return ImportJob{}, model.ErrNotFound
	}
	if job.State != "waitingForReview" || len(job.plans) == 0 {
		s.jobsMu.Unlock()
		return ImportJob{}, validationError("legacy import is not waiting for review")
	}
	plans := job.plans
	job.State = "processing"
	job.Message = "Committing converted scenes"
	job.UpdatedAt = time.Now().UTC()
	s.jobsMu.Unlock()
	ids := make([]string, 0, len(plans))
	for _, plan := range plans {
		if err := s.commitImportPlan(ctx, plan); err != nil {
			s.failJob(job, err)
			_ = os.RemoveAll(filepath.Dir(job.archivePath))
			return s.Job(id)
		}
		ids = append(ids, plan.scene.ID)
	}
	s.updateJob(job, func(job *ImportJob) {
		job.State = "complete"
		job.Progress = 100
		job.Message = fmt.Sprintf("Imported %d scenes", len(ids))
		job.SceneIDs = ids
		job.Scenes = nil
		job.plans = nil
	})
	_ = os.RemoveAll(filepath.Dir(job.archivePath))
	return s.Job(id)
}

func (s *Service) CommitImport(ctx context.Context, id string, relinks map[string]string) (ImportJob, error) {
	s.jobsMu.Lock()
	job, ok := s.jobs[id]
	if !ok {
		s.jobsMu.Unlock()
		return ImportJob{}, model.ErrNotFound
	}
	if job.State != "waitingForRelink" || job.plan == nil {
		s.jobsMu.Unlock()
		return ImportJob{}, validationError("import is not waiting for music relinking")
	}
	plan := job.plan
	for _, oldID := range job.UnresolvedSongs {
		if relinks[oldID] == "" {
			s.jobsMu.Unlock()
			return ImportJob{}, validationError("every unavailable song must be relinked")
		}
	}
	job.State = "processing"
	job.Message = "Saving soundscape"
	job.UpdatedAt = time.Now().UTC()
	s.jobsMu.Unlock()
	for i := range plan.scene.Voices {
		for j := range plan.scene.Voices[i].Tracks {
			track := &plan.scene.Voices[i].Tracks[j]
			if replacement := relinks[track.Song]; replacement != "" {
				track.Song = replacement
			}
		}
	}
	if err := s.commitImportPlan(ctx, plan); err != nil {
		s.failJob(job, err)
		_ = os.RemoveAll(filepath.Dir(job.archivePath))
		return s.Job(id)
	}
	s.updateJob(job, func(job *ImportJob) {
		job.State = "complete"
		job.Progress = 100
		job.Message = "Soundscape imported"
		job.SceneIDs = []string{plan.scene.ID}
		job.UnresolvedSongs = nil
		job.plan = nil
	})
	_ = os.RemoveAll(filepath.Dir(job.archivePath))
	return s.Job(id)
}

func (s *Service) commitImportPlan(ctx context.Context, plan *importPlan) error {
	saved, err := s.SaveScene(ctx, plan.scene, "")
	if err != nil {
		return err
	}
	plan.scene = saved
	if plan.coverPath != "" {
		cover, err := os.Open(plan.coverPath)
		if err != nil {
			return err
		}
		_, saveErr := s.SetCover(ctx, saved.ID, cover)
		closeErr := cover.Close()
		if saveErr != nil {
			return saveErr
		}
		if closeErr != nil {
			return closeErr
		}
	}
	return nil
}

func (s *Service) Job(id string) (ImportJob, error) {
	s.jobsMu.Lock()
	defer s.jobsMu.Unlock()
	job, ok := s.jobs[id]
	if !ok {
		return ImportJob{}, model.ErrNotFound
	}
	copy := *job
	copy.plan = nil
	copy.plans = nil
	copy.archivePath = ""
	return copy, nil
}

func (s *Service) updateJob(job *ImportJob, update func(*ImportJob)) {
	s.jobsMu.Lock()
	update(job)
	job.UpdatedAt = time.Now().UTC()
	s.jobsMu.Unlock()
}

func (s *Service) failJob(job *ImportJob, err error) {
	s.updateJob(job, func(job *ImportJob) {
		job.State = "failed"
		job.Message = err.Error()
		job.plan = nil
		job.plans = nil
	})
}
